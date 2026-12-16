"""Unified Local NLU router combining Semantic Intent Grammar, slots, and KB fallback."""
from __future__ import annotations

import datetime as dt
import html
import re
from typing import Any

from ..core.config import get_biz_config
from ..core.internal_api import call_internal_biz, get_staff_telegram_map, run_readonly_sql_json
from ..core.persona import extract_target_honorific, persona_spec
from ..core.sql_guard import sql_quote as _sql_quote, vn_bounds_sql as _vn_bounds_sql
from ..core.vi_text import (
    extract_third_party_mentions,
    fmt_signed_vnd,
    fmt_vnd,
    parse_period_spec,
    strip_vi,
    vn_now_str,
    vn_today_date,
)
from .report_sales_ops import handle_ban, handle_bep, handle_doanhthu, handle_tongquan, handle_topmon
from .report_orders_risk import handle_audit, handle_don, handle_huy, handle_khuyenmai
from .report_finance_hr import handle_ket, handle_kho, handle_lich, handle_loinhuan, handle_luong, handle_qr
from .report_digest import handle_help
from ..nlu.invocation import extract_period_phrase, is_system_doc_question
from ..nlu.system_kb import search_system_docs
from ..state.entity_cache import EntityCache
from ..state.memory import extract_slots_from_text
from ..state.telemetry import TelemetryStore

from .local_entities import _handle_entity_match, _handle_targeted_slice, _query_single_product
from .local_meta import _resolve_meta_faq
from .local_orders import _handle_recent_and_addon_orders
from .local_superlatives import (
    _answer_order_top_value,
    _answer_peak_hour_superlative,
    _answer_staff_superlative,
    _answer_top_product_superlative,
    _handle_period_comparison,
)
from ..nlu.semantic_engine import (
    extract_hour_range,
    extract_order_direction,
    match_semantic_intent,
)

def _answer_order_count(
    period_arg: str,
    order_type_filter: str | None = None,
    order_status_filter: str | None = None,
    hour_range: tuple[int, int] | None = None,
    cfg: dict[str, str] | None = None,
) -> dict[str, Any]:
    period = parse_period_spec(period_arg or "homnay")
    start_sql, end_sql = _vn_bounds_sql(period["fromDate"], period["toDate"])
    type_clause = f" AND o.order_type = {_sql_quote(order_type_filter)}" if order_type_filter else ""
    hour_clause = ""
    period_display = period["label"]
    if hour_range is not None:
        sh, eh = int(hour_range[0]), int(hour_range[1])
        hour_clause = (
            f" AND EXTRACT(HOUR FROM (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')) >= {sh}"
            f" AND EXTRACT(HOUR FROM (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')) < {eh}"
        )
        period_display = f"{period['label']} (khung giờ {sh}h–{eh}h)"
    rows = run_readonly_sql_json(
        f"""
        SELECT
          COUNT(*) FILTER (WHERE o.status <> 'VOIDED') AS active_total,
          COUNT(*) FILTER (WHERE o.status = 'PAID') AS paid_count,
          COUNT(*) FILTER (WHERE o.status = 'SERVING') AS serving_count,
          COUNT(*) FILTER (WHERE o.status = 'PENDING') AS pending_count,
          COUNT(*) FILTER (WHERE o.status = 'VOIDED') AS void_count,
          COUNT(*) FILTER (WHERE o.status <> 'VOIDED' AND o.order_type = 'TAKEAWAY') AS takeaway_count,
          COUNT(*) FILTER (WHERE o.status <> 'VOIDED' AND o.order_type = 'DINE_IN') AS dine_in_count,
          COALESCE(SUM(o.total_amount) FILTER (WHERE o.status <> 'VOIDED'), 0) AS total_amount
        FROM orders o
        WHERE o.created_at >= {start_sql} AND o.created_at < {end_sql}{type_clause}{hour_clause}
        """,
        max_rows=1,
        cfg=cfg,
    )
    r = rows[0] if rows else {}
    active = int(r.get("active_total") or 0)
    paid = int(r.get("paid_count") or 0)
    serving = int(r.get("serving_count") or 0)
    pending = int(r.get("pending_count") or 0)
    voided = int(r.get("void_count") or 0)
    tw_cnt = int(r.get("takeaway_count") or 0)
    di_cnt = int(r.get("dine_in_count") or 0)
    total_amt = fmt_vnd(r.get("total_amount") or 0)

    if order_status_filter == "UNPAID":
        unpaid_cnt = serving + pending
        return {
            "text": f"📦 Kỳ <b>{html.escape(period_display)}</b> có <b>{unpaid_cnt} đơn chưa thanh toán</b> ({serving} đang phục vụ · {pending} chờ xác nhận).",
            "slots": {"intent": "order_count", "period_raw": period_arg or "homnay", "order_type_filter": order_type_filter or ""},
        }
    if order_status_filter == "PENDING":
        return {
            "text": f"📦 Kỳ <b>{html.escape(period_display)}</b> có <b>{pending} đơn chờ xác nhận</b>.",
            "slots": {"intent": "order_count", "period_raw": period_arg or "homnay", "order_type_filter": order_type_filter or ""},
        }
    if order_status_filter == "SERVING":
        return {
            "text": f"📦 Kỳ <b>{html.escape(period_display)}</b> có <b>{serving} đơn đang phục vụ</b>.",
            "slots": {"intent": "order_count", "period_raw": period_arg or "homnay", "order_type_filter": order_type_filter or ""},
        }

    type_lbl = (
        "đơn Mang về"
        if order_type_filter == "TAKEAWAY"
        else ("đơn Tại bàn" if order_type_filter == "DINE_IN" else "đơn hàng")
    )
    extra = f" ({tw_cnt} Mang về · {di_cnt} Tại bàn)" if (not order_type_filter and active > 0) else ""
    parts = []
    if paid > 0:
        parts.append(f"{paid} đã thanh toán")
    if serving > 0:
        parts.append(f"{serving} đang phục vụ")
    if pending > 0:
        parts.append(f"{pending} chờ xác nhận")
    if voided > 0:
        parts.append(f"{voided} đã hủy")
    detail = f" — {' · '.join(parts)}" if parts else ""
    text = (
        f"📦 Kỳ <b>{html.escape(period_display)}</b> có <b>{active} {type_lbl}</b>{extra}{detail} · tổng giá trị <b>{total_amt}</b>."
        if active > 0
        else f"📦 Kỳ <b>{html.escape(period_display)}</b> chưa ghi nhận {type_lbl} nào" + (f" (có {voided} đơn đã hủy)." if voided > 0 else ".")
    )
    return {
        "text": text,
        "slots": {"intent": "order_count", "period_raw": period_arg or "homnay", "order_type_filter": order_type_filter or ""},
    }


def _answer_recent_orders_filtered(
    period_arg: str,
    order_type_filter: str | None = None,
    order_status_filter: str | None = None,
    limit: int = 5,
    explicit_period: bool = False,
    order_direction: str = "DESC",
    hour_range: tuple[int, int] | None = None,
    cfg: dict[str, str] | None = None,
) -> dict[str, Any]:
    is_asc = str(order_direction or "DESC").upper() == "ASC"
    has_hr = hour_range is not None
    default_lim = 10 if has_hr else (1 if is_asc else 5)
    lim = max(1, min(20, int(limit or default_lim)))
    if order_status_filter == "UNPAID":
        where_parts = ["o.status IN ('PENDING', 'SERVING')"]
    elif order_status_filter in ("PAID", "SERVING", "PENDING"):
        where_parts = [f"o.status = {_sql_quote(order_status_filter)}"]
    else:
        where_parts = ["o.status <> 'VOIDED'"]
    if order_type_filter:
        where_parts.append(f"o.order_type = {_sql_quote(order_type_filter)}")
    apply_period = bool(explicit_period or is_asc or has_hr)
    period = parse_period_spec(period_arg or "homnay")
    if apply_period:
        s_sql, e_sql = _vn_bounds_sql(period["fromDate"], period["toDate"])
        where_parts.append(f"o.created_at >= {s_sql} AND o.created_at < {e_sql}")
    if has_hr and hour_range is not None:
        sh, eh = int(hour_range[0]), int(hour_range[1])
        where_parts.append(
            f"EXTRACT(HOUR FROM (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')) >= {sh}"
            f" AND EXTRACT(HOUR FROM (o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')) < {eh}"
        )

    order_sql = "ORDER BY o.created_at ASC, o.id ASC" if is_asc else "ORDER BY o.created_at DESC, o.id DESC"
    fetch_cap = 200 if has_hr else lim
    rows = run_readonly_sql_json(
        f"""
        SELECT o.order_code, o.order_type, o.takeaway_number, dt.name AS table_name,
               o.status, o.total_amount,
               to_char(o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'HH24:MI dd/mm') AS created_vn
        FROM orders o
        LEFT JOIN dining_tables dt ON dt.id = o.table_id
        WHERE {' AND '.join(where_parts)}
        {order_sql}
        """,
        max_rows=fetch_cap,
        cfg=cfg,
    )
    type_lbl = (
        "đơn mang về"
        if order_type_filter == "TAKEAWAY"
        else ("đơn tại bàn" if order_type_filter == "DINE_IN" else "đơn hàng")
    )
    slots = {
        "intent": "recent_orders",
        "period_raw": period_arg or "homnay",
        "order_type_filter": order_type_filter or "",
        "order_direction": "ASC" if is_asc else "DESC",
        "limit": lim,
        "explicit_period": apply_period,
    }
    if rows:
        slots["order_code"] = str(rows[0]["order_code"])

    status_vi = {"PAID": "Đã thanh toán", "SERVING": "Đang phục vụ", "PENDING": "Chờ xác nhận"}
    if has_hr and hour_range is not None:
        sh, eh = int(hour_range[0]), int(hour_range[1])
        hr_label = f"{sh}h–{eh}h"
        if not rows:
            return {
                "text": f"🧾 Trong khung giờ <b>{hr_label}</b> ({html.escape(period['label'].lower())}) chưa ghi nhận {type_lbl} nào.",
                "slots": slots,
            }
        total_val = fmt_vnd(sum(float(r.get("total_amount") or 0) for r in rows))
        lines = [
            f"🧾 Trong khung giờ <b>{hr_label}</b> ({html.escape(period['label'].lower())}) có <b>{len(rows)} {type_lbl}</b> (tổng <b>{total_val}</b>):"
        ]
        for r in rows[:lim]:
            loc = r.get("table_name") or (f"Mang về #{r['takeaway_number']}" if r.get("takeaway_number") else "Mang về")
            st_lbl = status_vi.get(str(r.get("status") or ""), str(r.get("status") or ""))
            lines.append(
                f"• <code>{html.escape(str(r['order_code']))}</code> ({html.escape(str(loc))}) — "
                f"<b>{fmt_vnd(r['total_amount'])}</b> · {html.escape(st_lbl)} ({html.escape(str(r['created_vn']))})"
            )
        if len(rows) > lim:
            lines.append(f"<i>… và {len(rows) - lim} đơn khác.</i>")
        return {"text": "\n".join(lines), "slots": slots}

    if not rows:
        adj_empty = "đầu ngày" if is_asc else "gần đây"
        return {"text": f"🧾 Chưa ghi nhận {type_lbl} nào {adj_empty}.", "slots": slots}

    if lim == 1:
        r = rows[0]
        loc = r.get("table_name") or (f"Mang về #{r['takeaway_number']}" if r.get("takeaway_number") else "Mang về")
        st_lbl = status_vi.get(str(r.get("status") or ""), str(r.get("status") or ""))
        order_adj = f"đầu tiên ({period['label'].lower()})" if is_asc else "gần nhất"
        return {
            "text": (
                f"🧾 {type_lbl.capitalize()} {order_adj} là <code>{html.escape(str(r['order_code']))}</code> "
                f"({html.escape(str(loc))}) · <b>{fmt_vnd(r['total_amount'])}</b> · {html.escape(st_lbl)} lúc {html.escape(str(r['created_vn']))}."
            ),
            "slots": slots,
        }

    dir_lbl = "đầu tiên" if is_asc else "gần nhất"
    scope_lbl = f" ({period['label'].lower()})" if apply_period else ""
    lines = [f"🧾 <b>{len(rows)} {type_lbl} {dir_lbl}{html.escape(scope_lbl)}</b>"]
    for r in rows[:lim]:
        loc = r.get("table_name") or (f"Mang về #{r['takeaway_number']}" if r.get("takeaway_number") else "Mang về")
        st_lbl = status_vi.get(str(r.get("status") or ""), str(r.get("status") or ""))
        lines.append(
            f"• <code>{html.escape(str(r['order_code']))}</code> ({html.escape(str(loc))}) — "
            f"<b>{fmt_vnd(r['total_amount'])}</b> · {html.escape(st_lbl)} ({html.escape(str(r['created_vn']))})"
        )
    return {"text": "\n".join(lines), "slots": slots}


def _handle_followup_local(
    norm_q: str,
    slots: dict[str, Any],
    cfg: dict[str, str] | None = None,
) -> dict[str, Any] | None:
    if not slots:
        return None

    # 1. Refine previous list/order query limit or takeaway filter ("một đơn thôi", "top 3", "xem đủ")
    last_intent_val = str(slots.get("intent") or "")
    if last_intent_val in ("recent_orders", "order_count", "topmon_best", "topmon_slow"):
        m_num = re.match(
            r"^(?:chi|lay|xem|cho|top)?\s*(?:(\d{1,2})|(mot|hai|ba|bon|nam))\s*(?:don|hoa don|mon|cai|ban)?\s*(?:thoi|nhe|nha|a)?$",
            norm_q,
        )
        word_nums = {"mot": 1, "hai": 2, "ba": 3, "bon": 4, "nam": 5}
        if m_num and len(norm_q.split()) <= 6:
            new_lim = int(m_num.group(1)) if m_num.group(1) else word_nums.get(str(m_num.group(2) or ""), 5)
            new_lim = max(1, min(20, new_lim))
            if last_intent_val == "recent_orders":
                return _answer_recent_orders_filtered(
                    str(slots.get("period_raw") or "homnay"),
                    order_type_filter=str(slots.get("order_type_filter") or "") or None,
                    limit=new_lim,
                    explicit_period=bool(slots.get("explicit_period")),
                    cfg=cfg,
                )

    # 1b. Expand "xem đủ top 10"
    if any(k in norm_q for k in ("xem du", "top 10", "ca danh sach", "danh sach day du")) and slots.get("intent") in ("topmon_best", "topmon_slow"):
        p_arg = str(slots.get("period_raw") or "")
        arg = f"cham {p_arg}".strip() if slots.get("intent") == "topmon_slow" else p_arg
        return {"text": handle_topmon(arg, cfg=cfg), "slots": slots}

    # 2. Follow-up about previously mentioned order_code ("Đơn đó là ăn tại quán hay mang đi?", "Ai thu ngân?", "Hết mấy tiền?")
    if (
        slots.get("order_code")
        and extract_order_direction(norm_q) != "ASC"
        and extract_hour_range(norm_q) is None
        and not any(k in norm_q for k in ("dau tien", "som nhat", "mo hang", "gan nhat", "moi nhat", "khung gio", "bao nhieu don", "co may don"))
    ):
        ocode = str(slots["order_code"])
        refers_order = any(k in norm_q for k in ("don do", "don nay", "don vua roi")) or (
            len(norm_q.split()) <= 10
            and not extract_period_phrase(norm_q)
            and any(
                k in norm_q
                for k in (
                    "an tai quan", "tai quan", "tai ban", "mang di", "mang ve",
                    "ban nao", "thu ngan", "ai tao", "ai chot", "thanh toan chua",
                    "da tra tien", "bao nhieu tien", "het bao nhieu", "chi tiet",
                )
            )
        )
        if refers_order:
            ord_rows = run_readonly_sql_json(
                f"""
                SELECT o.order_code, o.order_type, o.takeaway_number, dt.name AS table_name,
                       o.status, o.payment_method, o.total_amount,
                       COALESCE(e.short_name, u.username, '—') AS cashier_name,
                       to_char(o.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'HH24:MI dd/mm') AS created_vn
                FROM orders o
                LEFT JOIN dining_tables dt ON dt.id = o.table_id
                LEFT JOIN users u ON u.id = o.cashier_id
                LEFT JOIN employees e ON e.id = u.employee_id
                WHERE UPPER(o.order_code) = UPPER({_sql_quote(ocode)})
                """,
                max_rows=1,
                cfg=cfg,
            )
            if ord_rows:
                r = ord_rows[0]
                if r.get("order_type") == "TAKEAWAY":
                    kind_txt = f"Mang về #{r.get('takeaway_number') or ''}".strip()
                else:
                    tbl = r.get("table_name") or "Tại bàn"
                    kind_txt = f"Ăn tại quán ({tbl})"
                if any(k in norm_q for k in ("chi tiet", "nhung mon", "goi gi")):
                    return {"text": handle_don(ocode, cfg=cfg), "slots": slots}
                return {
                    "text": (
                        f"🧾 Đơn <code>{html.escape(str(r['order_code']))}</code> là đơn <b>{html.escape(kind_txt)}</b> "
                        f"· Tổng: <b>{fmt_vnd(r['total_amount'])}</b> · Trạng thái: <b>{html.escape(str(r['status']))}</b> "
                        f"({html.escape(str(r.get('payment_method') or 'Chưa TT'))} · TN {html.escape(str(r['cashier_name']))} lúc {html.escape(str(r['created_vn']))})."
                    ),
                    "slots": {**slots, "table_name": r.get("table_name") or slots.get("table_name")},
                }

    # 3. Follow-up about previously mentioned table_name
    if slots.get("table_name") and any(k in norm_q for k in ("ban do", "ban nay")) and not any(k in norm_q for k in ("ban chay", "ban cham")):
        m_num = re.search(r"(\d+)", str(slots["table_name"]))
        if m_num:
            sliced_tbl = _handle_targeted_slice(f"ban {m_num.group(1)}", "", cfg=cfg)
            if sliced_tbl:
                return sliced_tbl

    # 4. Pronoun follow-up about previously mentioned product
    if slots.get("product_name"):
        pname = str(slots["product_name"])
        new_period = extract_period_phrase(norm_q)
        if any(k in norm_q for k in ("mon do", "mon nay", "no")) and any(k in norm_q for k in ("gia", "bao nhieu tien", "may tien")):
            return _query_single_product(pname, str(slots.get("period_raw") or ""), ask_price_only=True, cfg=cfg)
        if any(k in norm_q for k in ("mon do", "mon nay")) or (new_period and slots.get("intent") in ("topmon_best", "product_sales")):
            return _query_single_product(pname, new_period or str(slots.get("period_raw") or ""), cfg=cfg)

    # 5. Period-shift follow-up ("còn hôm qua?", "còn tuần trước?")
    new_period = extract_period_phrase(norm_q)
    if new_period and any(k in norm_q for k in ("con ", "the ", "sao", "thi sao")) and len(norm_q.split()) <= 7:
        last_intent = str(slots.get("intent") or "")
        if last_intent == "topmon_best":
            return _answer_top_product_superlative(new_period, slow=False, cfg=cfg)
        if last_intent == "topmon_slow":
            return _answer_top_product_superlative(new_period, slow=True, cfg=cfg)
        if last_intent == "peak_hour":
            return _answer_peak_hour_superlative(new_period, cfg=cfg)
        cmd_map = {
            "don": lambda p: handle_don(p, cfg=cfg),
            "doanhthu": lambda p: handle_doanhthu(p, cfg=cfg),
            "ket": lambda p: handle_ket(p, cfg=cfg),
            "kho": lambda p: handle_kho(p, cfg=cfg),
            "khuyenmai": lambda p: handle_khuyenmai(p, cfg=cfg),
            "huy": lambda p: handle_huy(p, cfg=cfg),
            "loinhuan": lambda p: handle_loinhuan(p, cfg=cfg),
            "luong": lambda p: handle_luong(p, cfg=cfg),
            "bep": lambda p: handle_bep(p, cfg=cfg),
            "tongquan": lambda p: handle_tongquan(p, cfg=cfg),
        }
        if last_intent in cmd_map:
            return {"text": cmd_map[last_intent](new_period), "slots": {**slots, "period_raw": new_period}}

    return None


def _answer_menu_catalog(
    norm_q: str,
    period_arg: str,
    cache: EntityCache | None = None,
    cfg: dict[str, str] | None = None,
) -> dict[str, Any]:
    prods = cache.get_products(cfg=cfg) if cache is not None else run_readonly_sql_json(
        "SELECT id, name, price, station, is_available FROM products ORDER BY sort_order ASC, id ASC",
        max_rows=300,
        cfg=cfg,
    )
    if not prods:
        return {"text": "📋 Thực đơn hiện chưa có món nào.", "slots": {"intent": "menu_catalog"}}
    if any(k in norm_q for k in ("tam het", "het mon", "tam ngung")):
        paused = [p for p in prods if not bool(p.get("is_available", True))]
        if not paused:
            return {"text": f"✅ Hiện không có món nào tạm hết — cả <b>{len(prods)} món</b> đều đang mở bán.", "slots": {"intent": "menu_catalog"}}
        return {"text": f"⏸ Có <b>{len(paused)}/{len(prods)} món</b> tạm hết: {', '.join(html.escape(str(p['name'])) for p in paused[:12])}.", "slots": {"intent": "menu_catalog"}}

    padded_q = f" {norm_q} "
    matched = sorted(
        [p for p in prods if len(strip_vi(str(p.get("name") or ""))) >= 4 and f" {strip_vi(str(p['name']))} " in padded_q],
        key=lambda p: len(strip_vi(str(p["name"]))),
        reverse=True,
    )
    if matched:
        asks_sales = any(k in norm_q for k in ("ban duoc", "bao nhieu phan", "may phan", "may ly", "may to", "doanh thu"))
        return _query_single_product(str(matched[0]["name"]), period_arg, ask_price_only=(not asks_sales), cfg=cfg)

    if any(k in norm_q for k in ("danh muc", "nhom mon", "loai mon", "nhung nhom")):
        cat_rows = run_readonly_sql_json(
            """
            SELECT COALESCE(md.name, 'Khác') AS cat_name, COUNT(p.id) AS prod_cnt
            FROM products p
        LEFT JOIN v_bot_lookup md ON md.id = p.category_id
            GROUP BY COALESCE(md.name, 'Khác')
            ORDER BY prod_cnt DESC, cat_name ASC
            """,
            max_rows=30,
            cfg=cfg,
        )
        cat_txt = ", ".join(f"{html.escape(str(c['cat_name']))} ({c['prod_cnt']} món)" for c in cat_rows)
        return {"text": f"📂 Thực đơn hiện có <b>{len(cat_rows)} danh mục</b> ({len(prods)} món): {cat_txt}.", "slots": {"intent": "menu_catalog"}}

    if any(k in norm_q for k in ("dat nhat", "re nhat")):
        asc = "re nhat" in norm_q
        sorted_p = sorted(prods, key=lambda p: float(p.get("price") or 0), reverse=(not asc))
        top1 = sorted_p[0]
        return {"text": f"🍜 Món giá {'thấp' if asc else 'cao'} nhất thực đơn: <b>{html.escape(str(top1['name']))}</b> (<b>{fmt_vnd(top1['price'])}</b>).", "slots": {"intent": "menu_catalog"}}

    fillers = {
        "quan", "minh", "co", "ban", "khong", "het", "roi", "chua", "con", "gia", "bao",
        "nhieu", "phan", "to", "ly", "mon", "nhung", "nao", "may", "loai", "them", "oi",
        "a", "em", "anh", "chi", "giup", "xem", "tim", "kiem", "tra", "hom", "nay", "qua",
        "tuan", "thang", "duoc", "dang", "tien", "hay", "la", "gi",
    }
    q_tokens = [t for t in norm_q.split() if len(t) >= 2 and t not in fillers]
    frag = " ".join(q_tokens)
    if frag and len(frag) >= 3 and not any(k in norm_q for k in ("thuc don", "menu", "bang gia", "dat nhat", "re nhat", "tam het", "het mon", "tam ngung")):
        frag_matches = [
            p for p in prods
            if frag in strip_vi(str(p.get("name") or ""))
            or (len(q_tokens) >= 2 and all(t in strip_vi(str(p.get("name") or "")) for t in q_tokens))
        ]
        if frag_matches:
            avail_m = sum(1 for m in frag_matches if m.get("is_available", True))
            sample_m = ", ".join(
                f"{html.escape(str(m['name']))} ({fmt_vnd(m['price'])}{' · Tạm hết' if not m.get('is_available', True) else ''})"
                for m in frag_matches[:6]
            )
            return {
                "text": f"✅ Quán có <b>{avail_m}/{len(frag_matches)} món</b> \"{html.escape(frag)}\": {sample_m}.",
                "slots": {"intent": "menu_catalog"},
            }

    avail_cnt = sum(1 for p in prods if p.get("is_available", True))
    sample = ", ".join(f"{html.escape(str(p['name']))} ({fmt_vnd(p['price'])})" for p in prods[:8])
    return {"text": f"📋 Thực đơn có <b>{len(prods)} món</b> ({avail_cnt} đang bán). Một số món: {sample}.", "slots": {"intent": "menu_catalog"}}


def _answer_staff_list(cfg: dict[str, str] | None = None) -> dict[str, Any]:
    rows = run_readonly_sql_json(
        """
        SELECT COALESCE(e.short_name, e.full_name) AS name, pos.name AS pos_name
        FROM employees e
        LEFT JOIN v_bot_lookup pos ON pos.id = e.position_id
        WHERE e.is_deleted = FALSE
          AND NOT EXISTS (SELECT 1 FROM users u WHERE u.employee_id = e.id AND u.is_system_account = TRUE)
        ORDER BY e.id ASC
        """,
        max_rows=50,
        cfg=cfg,
    )
    if not rows:
        return {"text": "👥 Chưa ghi nhận nhân sự nào đang hoạt động.", "slots": {"intent": "staff_list"}}
    names = ", ".join(
        f"{html.escape(str(r['name']))}" + (f" ({html.escape(str(r['pos_name']))})" if r.get("pos_name") else "")
        for r in rows[:15]
    )
    return {"text": f"👥 Quán hiện có <b>{len(rows)} nhân sự</b>: {names}.", "slots": {"intent": "staff_list"}}


def _dispatch_semantic_match(
    sem: dict[str, Any],
    cache: EntityCache | None = None,
    cfg: dict[str, str] | None = None,
) -> dict[str, Any] | None:
    iid = sem.get("intent_id")
    period_arg = str(sem.get("period") or "homnay")
    if iid == "product_top_popularity":
        res = _answer_top_product_superlative(period_arg, slow=False, cfg=cfg, sort_mode="quantity")
        return {**res, "route": "local_semantic", "intent_id": iid}
    if iid == "product_top_revenue":
        res = _answer_top_product_superlative(period_arg, slow=False, cfg=cfg, sort_mode="revenue")
        return {**res, "route": "local_semantic", "intent_id": iid}
    if iid == "product_slow_popularity":
        res = _answer_top_product_superlative(period_arg, slow=True, cfg=cfg)
        return {**res, "route": "local_semantic", "intent_id": iid}
    if iid in ("product_list_popularity", "product_list_revenue"):
        return {
            "text": handle_topmon(period_arg, cfg=cfg),
            "slots": {"intent": "topmon", "period_raw": period_arg},
            "route": "fast_path",
            "intent_id": iid,
        }
    if iid in ("hour_peak_density", "hour_quiet_density"):
        res = _answer_peak_hour_superlative(period_arg, cfg=cfg, quiet=(iid == "hour_quiet_density"))
        return {**res, "route": "local_semantic", "intent_id": iid}
    if iid == "staff_top_void":
        res = _answer_staff_superlative("huy don nhieu nhat", period_arg, cfg=cfg)
        return {**res, "route": "local_semantic", "intent_id": iid} if res else None
    if iid == "staff_top_orders":
        res = _answer_staff_superlative("thu ngan nhieu don nhat", period_arg, cfg=cfg)
        return {**res, "route": "local_semantic", "intent_id": iid} if res else None
    if iid == "order_top_value":
        res = _answer_order_top_value(period_arg, cfg=cfg)
        return {**res, "route": "local_semantic", "intent_id": iid}
    if iid == "order_detail" and sem.get("order_code"):
        return {"text": handle_don(str(sem["order_code"]), cfg=cfg), "slots": {"intent": "order_detail", "order_code": sem["order_code"]}, "route": "local_semantic", "intent_id": iid}
    if iid == "menu_catalog":
        res = _answer_menu_catalog(str(sem.get("norm_text") or ""), period_arg, cache=cache, cfg=cfg)
        return {**res, "route": "local_semantic", "intent_id": iid}
    if iid == "payment_breakdown":
        sl = _handle_targeted_slice(str(sem.get("norm_text") or ""), period_arg, cfg=cfg)
        if sl:
            return {**sl, "route": "local_semantic", "intent_id": iid}
    if iid == "staff_list":
        res = _answer_staff_list(cfg=cfg)
        return {**res, "route": "fast_path", "intent_id": iid}
    if iid == "active_sessions":
        sl = _handle_targeted_slice("dang dang nhap", period_arg, cfg=cfg)
        if sl:
            return {**sl, "route": "fast_path", "intent_id": iid}
    if iid == "table_live_status":
        if sem.get("table_number") is not None:
            sl_tbl = _handle_targeted_slice(f"ban {int(sem['table_number'])}", period_arg, cfg=cfg)
            if sl_tbl:
                return {**sl_tbl, "route": "fast_path", "intent_id": iid}
        return {"text": handle_ban(cfg=cfg), "slots": {"intent": "ban"}, "route": "fast_path", "intent_id": iid}
    if iid == "recent_orders":
        ord_dir = str(sem.get("order_direction") or "DESC")
        hr_range = sem.get("hour_range")
        if sem.get("explicit_limit"):
            lim = int(sem.get("top_limit") or 5)
        elif hr_range is not None:
            lim = 10
        elif ord_dir == "ASC":
            lim = 1
        else:
            lim = 5
        res = _answer_recent_orders_filtered(
            period_arg,
            order_type_filter=sem.get("order_type_filter"),
            order_status_filter=sem.get("order_status_filter"),
            limit=lim,
            explicit_period=bool(sem.get("explicit_period")),
            order_direction=ord_dir,
            hour_range=hr_range,
            cfg=cfg,
        )
        return {**res, "route": "local_semantic", "intent_id": iid}
    if iid == "order_count":
        res = _answer_order_count(
            period_arg,
            order_type_filter=sem.get("order_type_filter"),
            order_status_filter=sem.get("order_status_filter"),
            hour_range=sem.get("hour_range"),
            cfg=cfg,
        )
        return {**res, "route": "local_semantic", "intent_id": iid}
    if iid == "period_comparison":
        cmp_res = _handle_period_comparison(str(sem.get("norm_text") or ""), cfg=cfg)
        if cmp_res:
            return {**cmp_res, "route": "local_semantic", "intent_id": iid}

    fast_handlers = {
        "fast_path_overview": lambda: handle_tongquan(period_arg, cfg=cfg),
        "fast_path_revenue": lambda: handle_doanhthu(period_arg, cfg=cfg),
        "fast_path_profit": lambda: handle_loinhuan(period_arg, cfg=cfg),
        "fast_path_cashflow": lambda: handle_ket(period_arg, cfg=cfg),
        "fast_path_qr": lambda: handle_qr(cfg=cfg),
        "fast_path_kitchen": lambda: handle_bep(period_arg, cfg=cfg),
        "fast_path_inventory": lambda: handle_kho(period_arg, cfg=cfg),
        "fast_path_discounts": lambda: handle_khuyenmai(period_arg, cfg=cfg),
        "fast_path_voids": lambda: handle_huy(period_arg, cfg=cfg),
        "fast_path_audit": lambda: handle_audit("", cfg=cfg),
        "fast_path_schedule": lambda: handle_lich(period_arg, cfg=cfg),
        "fast_path_payroll": lambda: handle_luong(period_arg, cfg=cfg),
    }
    if iid in fast_handlers:
        return {
            "text": fast_handlers[iid](),
            "slots": {"intent": str(sem.get("command_equivalent") or iid), "period_raw": period_arg},
            "route": "fast_path",
            "intent_id": iid,
        }
    return None


def try_answer_locally(
    clean_q: str,
    cfg: dict[str, str] | None = None,
    slots: dict[str, Any] | None = None,
    cache: EntityCache | None = None,
    telemetry: TelemetryStore | None = None,
    cc_tags: list[str] | None = None,
    cc_honorific: str = "",
    persona_key: str = "minh_ban",
    local_enabled: bool = True,
    allow_kb_fallback: bool = False,
) -> dict[str, Any] | None:
    """
    Attempt 0-token focused resolution before calling Gemini AI.
    Returns {'text': str, 'slots': dict, 'route': str} or None to fall through to Gemini.
    """
    if not local_enabled:
        return None
    norm_q = strip_vi(clean_q)
    if not norm_q:
        return None
    cache = cache or EntityCache()

    meta = _resolve_meta_faq(
        norm_q,
        cfg=cfg,
        telemetry=telemetry,
        cc_tags=cc_tags,
        cc_honorific=cc_honorific,
        persona_key=persona_key,
    )
    if meta:
        return {**meta, "route": "local"}

    if is_system_doc_question(clean_q):
        if allow_kb_fallback:
            proj_dir = (cfg or {}).get("project_dir") or None
            if proj_dir == "/tmp":
                proj_dir = None
            chunks = search_system_docs(clean_q, project_dir=proj_dir, max_chunks=2)
            if chunks:
                body = "\n\n".join(
                    f"📘 <b>{html.escape(str(c.get('heading') or c.get('source')))}</b>\n{html.escape(str(c.get('content') or c.get('snippet') or ''))}"
                    for c in chunks
                )
                return {"text": body, "slots": {"intent": "system_kb"}, "route": "system_kb"}
        return None

    m_code = re.search(r"\b((?:HD|ORD)-[A-Z0-9-]+)\b", clean_q, re.I)
    if m_code:
        code = m_code.group(1).upper()
        return {"text": handle_don(code, cfg=cfg), "slots": {"intent": "order_detail", "order_code": code}, "route": "fast_path"}

    period_arg = extract_period_phrase(norm_q)

    # Run recent/addon & comparison & targeted slices before falling back on stale slots
    recent_res = _handle_recent_and_addon_orders(norm_q, cfg=cfg)
    if recent_res:
        return {**recent_res, "route": "local"}

    cmp_res = _handle_period_comparison(norm_q, cfg=cfg)
    if cmp_res:
        return {**cmp_res, "route": "local"}

    # Semantic Intent Grammar evaluation (handles synonyms like "bán chạy nhất" vs "được gọi nhiều nhất")
    sem = match_semantic_intent(clean_q)
    if sem.get("guard_blocked"):
        return None
    if sem.get("intent_id") == "system_docs":
        if allow_kb_fallback:
            proj_dir = (cfg or {}).get("project_dir") or None
            if proj_dir == "/tmp":
                proj_dir = None
            chunks = search_system_docs(clean_q, project_dir=proj_dir, max_chunks=2)
            if chunks:
                body = "\n\n".join(
                    f"📘 <b>{html.escape(str(c.get('heading') or c.get('source')))}</b>\n{html.escape(str(c.get('content') or c.get('snippet') or ''))}"
                    for c in chunks
                )
                return {"text": body, "slots": {"intent": "system_kb"}, "route": "system_kb"}
        return None

    semantic_superlative_ids = {
        "product_top_popularity",
        "product_top_revenue",
        "product_slow_popularity",
        "product_list_popularity",
        "product_list_revenue",
        "hour_peak_density",
        "hour_quiet_density",
        "staff_top_void",
        "staff_top_orders",
        "order_top_value",
        "recent_orders",
        "order_count",
        "period_comparison",
    }

    if slots and not sem.get("matched"):
        fu = _handle_followup_local(norm_q, slots, cfg=cfg)
        if fu:
            return {**fu, "route": "local"}

    # High-specificity semantic superlatives run before slices/entity match
    if sem.get("matched") and sem.get("intent_id") in semantic_superlative_ids:
        dispatched = _dispatch_semantic_match(sem, cache=cache, cfg=cfg)
        if dispatched is not None:
            return dispatched

    # Narrow slices (table #N, active IPs, cash/transfer/takeaway/QR slices)
    sliced = _handle_targeted_slice(norm_q, period_arg, cfg=cfg)
    if sliced:
        return {**sliced, "route": "local"}

    # Specific product or employee entity match (runs BEFORE broad fast-path module reports)
    ent = _handle_entity_match(norm_q, period_arg, cache, cfg=cfg)
    if ent:
        return {**ent, "route": "local"}

    # Remaining matched semantic fast-paths (overview, revenue, cashflow, schedule, payroll, tables...)
    if sem.get("matched"):
        dispatched = _dispatch_semantic_match(sem, cache=cache, cfg=cfg)
        if dispatched is not None:
            return dispatched

    if slots:
        fu = _handle_followup_local(norm_q, slots, cfg=cfg)
        if fu:
            return {**fu, "route": "local"}

    return None

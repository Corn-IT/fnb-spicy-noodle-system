import {
  HandbookSurface,
  HandbookSurfaceChoice,
  collectHandbookArticleSearchFields,
  handbookSectionSlug,
  resolveHandbookSection,
  type HandbookArticle,
  type HandbookImage,
  type HandbookSurface as HandbookSurfaceValue,
  type HandbookSurfaceChoice as HandbookSurfaceChoiceValue,
} from '@fnb/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, BookOpen, Info, ListChecks, MonitorSmartphone, Search, X } from 'lucide-react';
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';

import { DelayedPageFallback } from '@/components/loading';
import { Button } from '@/components/ui/button';
import { useStoreSettings } from '@/hooks/use-store-settings';
import { HANDBOOK_LABEL, HANDBOOK_PATH } from '@/lib/app-navigation';
import { usePosDeviceMode } from '@/lib/pos-device-mode';
import { ThemeModeContext } from '@/lib/theme-mode-context';
import { useAuthStore } from '@/stores/auth.store';
import { cn } from '@/utils/cn';
import { matchesVietnameseQuery } from '@/utils/search';
import { getHandbook, getHandbookImage } from '../api/handbook.api';
import {
  HANDBOOK_SURFACE_LABELS,
  HANDBOOK_SURFACE_OPTIONS,
  POS_DESKTOP_WIDE_MIN_WIDTH,
  POS_TOUCH_MIN_WIDTH,
  POS_TOUCH_SHORT_MAX_HEIGHT,
  isTouchShortViewport,
  readStoredHandbookSurfaceChoice,
  resolveActiveHandbookSurface,
  useHandbookViewport,
  writeStoredHandbookSurfaceChoice,
} from '../utils/handbook-surface';
import { HandbookImageDialog } from './handbook-image-dialog';

const modes = [
  { id: 'module', label: 'Theo phân hệ', Icon: BookOpen },
  { id: 'workflow', label: 'Theo công việc', Icon: ListChecks },
] as const;

function SurfaceSelectorBar({
  choice,
  activeSurface,
  isShortTouchScreen,
  onChange,
}: {
  choice: HandbookSurfaceChoiceValue;
  activeSurface: HandbookSurfaceValue;
  isShortTouchScreen: boolean;
  onChange: (next: HandbookSurfaceChoiceValue) => void;
}) {
  const activeLabel = HANDBOOK_SURFACE_LABELS[activeSurface];
  const detailHint =
    activeSurface === HandbookSurface.TOUCH
      ? isShortTouchScreen
        ? `Màn cảm ứng thấp (≤ ${POS_TOUCH_SHORT_MAX_HEIGHT} px): Đổi/Gộp bàn và Giảm giá nằm trong “Thêm…”.`
        : `POS cảm ứng hỗ trợ từ ${POS_TOUCH_MIN_WIDTH} px; màn thấp ≤ ${POS_TOUCH_SHORT_MAX_HEIGHT} px gom thêm nút vào “Thêm…”.`
      : activeSurface === HandbookSurface.DESKTOP_NARROW
        ? `POS thường dưới ${POS_DESKTOP_WIDE_MIN_WIDTH} px chia 3 thẻ Bàn · Món · Đơn.`
        : `POS thường từ ${POS_DESKTOP_WIDE_MIN_WIDTH} px hiển thị sơ đồ bàn song song khung đơn.`;

  return (
    <section
      aria-label="Giao diện đang thao tác"
      data-testid="handbook-surface-selector"
      data-surface-choice={choice}
      data-active-surface={activeSurface}
      data-touch-short={activeSurface === HandbookSurface.TOUCH && isShortTouchScreen ? 'true' : 'false'}
      className="mb-4 rounded-xl border bg-card p-3 sm:p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-card-foreground">
          <MonitorSmartphone className="h-4 w-4 shrink-0 text-primary-text" aria-hidden="true" />
          <span>Giao diện đang thao tác</span>
        </div>
        <p
          data-testid="handbook-active-surface-badge"
          className="text-xs font-medium text-muted-foreground"
        >
          {choice === HandbookSurfaceChoice.AUTO
            ? `Đang áp dụng tự động: ${activeLabel}`
            : `Đang xem hướng dẫn: ${activeLabel}`}
        </p>
      </div>

      <div
        role="group"
        aria-label="Giao diện đang thao tác"
        className="mt-2.5 grid grid-cols-1 gap-1.5 min-[420px]:grid-cols-2 lg:flex lg:flex-wrap"
      >
        {HANDBOOK_SURFACE_OPTIONS.map((option) => {
          const selected = choice === option.id;
          return (
            <Button
              key={option.id}
              type="button"
              size="sm"
              variant={selected ? 'default' : 'outline'}
              aria-pressed={selected}
              data-testid={`handbook-surface-option-${option.id}`}
              onClick={() => onChange(option.id)}
              className={cn(
                'h-auto min-h-11 justify-start whitespace-normal px-3 py-2 text-left text-xs font-semibold leading-snug sm:justify-center sm:text-center sm:text-sm',
                'lg:min-h-10',
              )}
            >
              {option.label}
            </Button>
          );
        })}
      </div>

      <p
        data-testid="handbook-surface-hint"
        className="mt-2 text-xs leading-relaxed text-muted-foreground"
      >
        {detailHint}
      </p>
    </section>
  );
}

function SectionImage({ image, dark }: { image: HandbookImage; dark: boolean }) {
  const file = dark && image.darkFile ? image.darkFile : image.file;
  const figure = useRef<HTMLElement>(null);
  const illustrationHeight = useRef<number>(undefined);
  const [inRange, setInRange] = useState(false);
  const [loaded, setLoaded] = useState<{ file: string; url: string }>();
  const [failedFile, setFailedFile] = useState<string>();
  const src = loaded?.file === file ? loaded.url : undefined;
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const target = figure.current;
    if (!target || typeof IntersectionObserver === 'undefined') {
      setInRange(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        setInRange(true);
        observer.disconnect();
      },
      { rootMargin: '80px 0px' },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!inRange) return;
    const controller = new AbortController();
    setLoaded(undefined);
    setFailedFile(undefined);
    let url: string | undefined;
    void getHandbookImage(file, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setLoaded({ file, url });
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailedFile(file);
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [file, attempt, inRange]);

  return (
    <figure
      ref={figure}
      data-image-file={file}
      className="mx-auto my-4 w-full max-w-5xl overflow-hidden rounded-xl border bg-card sm:my-5"
    >
      {src ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={`Phóng to ảnh. ${image.alt}`}
          className="block w-full cursor-zoom-in bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <img
            src={src}
            alt={image.alt}
            className="mx-auto max-h-[36rem] max-w-full object-contain"
            onLoad={(event) => {
              illustrationHeight.current = event.currentTarget.clientHeight;
            }}
          />
        </button>
      ) : (
        <div
          className="flex min-h-28 items-center justify-center gap-2 p-4 text-sm text-muted-foreground"
          style={{ minHeight: illustrationHeight.current }}
          role="status"
        >
          {failedFile === file ? (
            <>
              Không tải được ảnh.{' '}
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setAttempt((count) => count + 1);
                }}
              >
                Thử lại
              </Button>
            </>
          ) : inRange ? (
            'Đang tải ảnh…'
          ) : null}
        </div>
      )}
      <figcaption className="border-t px-3 py-3 text-center sm:px-6 sm:py-4">
        <p className="break-words text-sm font-semibold leading-snug text-card-foreground sm:text-base">
          {image.alt}
        </p>
        <p className="mx-auto mt-1 max-w-[60ch] break-words text-sm leading-relaxed text-card-foreground/85 sm:text-base">
          {image.caption}
        </p>
      </figcaption>
      <HandbookImageDialog open={open} onOpenChange={setOpen} image={image} src={src} />
    </figure>
  );
}

function ArticleView({
  article,
  articles,
  activeSurface,
  surfaceBar,
}: {
  article: HandbookArticle;
  articles: HandbookArticle[];
  activeSurface: HandbookSurfaceValue;
  surfaceBar: React.ReactNode;
}) {
  const { hash, state } = useLocation();
  const dark = useContext(ThemeModeContext) === 'dark';

  const sections = useMemo(() => {
    const sectionCounts = new Map<string, number>();
    return article.sections.map((section) => {
      const key = handbookSectionSlug(section.title);
      const count = (sectionCounts.get(key) ?? 0) + 1;
      sectionCounts.set(key, count);
      const resolved = resolveHandbookSection(section, activeSurface);
      return {
        ...resolved,
        id: section.anchor ?? (count === 1 ? `muc-${key}` : `muc-${key}-${count}`),
      };
    });
  }, [article.sections, activeSurface]);

  const related = (article.related ?? []).flatMap((id) => articles.filter((item) => item.id === id));

  useEffect(() => {
    const target = hash ? document.getElementById(hash.slice(1)) : null;
    (target ?? document.getElementById('handbook-article'))?.scrollIntoView({ block: 'start' });
  }, [hash, article.id]);

  return (
    <article
      id="handbook-article"
      data-active-surface={activeSurface}
      className="min-w-0 scroll-mt-4 space-y-5 sm:space-y-6"
    >
      <header className="min-w-0">
        <Link
          to={`${HANDBOOK_PATH}?muc=${article.kind}`}
          state={state}
          className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary-text hover:underline"
        >
          <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" /> Về mục lục
        </Link>
        <h1 className="mt-1.5 break-words text-2xl font-bold tracking-tight sm:text-3xl">
          {article.title}
        </h1>
        <p className="mt-2 break-words text-sm leading-relaxed text-muted-foreground sm:text-base">
          {article.summary}
        </p>
      </header>

      {surfaceBar}

      {sections.length > 1 ? (
        <nav aria-label="Các mục trong bài" className="rounded-xl border bg-card p-3.5 sm:p-4">
          <h2 className="font-semibold">Trong bài này</h2>
          <ul className="mt-2 grid gap-1 sm:grid-cols-2">
            {sections.map((section) => (
              <li key={section.id} className="min-w-0">
                <Link
                  to={`#${section.id}`}
                  state={state}
                  className="inline-block break-words py-1.5 text-sm text-primary-text hover:underline"
                >
                  {section.title}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}

      {sections.map((section) => (
        <section
          id={section.id}
          key={section.id}
          data-has-surface-variant={section.hasVariant ? 'true' : 'false'}
          className="min-w-0 scroll-mt-4 border-t pt-5"
        >
          <h2 className="break-words text-lg font-semibold sm:text-xl">{section.title}</h2>
          {section.availabilityNote ? (
            <div
              role="note"
              data-testid="handbook-availability-note"
              className="mt-3 flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm leading-relaxed text-amber-950 dark:text-amber-100"
            >
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
              <p className="min-w-0 break-words">{section.availabilityNote}</p>
            </div>
          ) : null}
          {section.paragraphs.map((paragraph, index) => (
            <p
              key={index}
              className="mt-3 whitespace-pre-line break-words text-sm leading-relaxed sm:text-base"
            >
              {paragraph}
            </p>
          ))}
          {section.images
            ?.filter((image) => image.afterStep === undefined)
            .map((image, idx) => (
              <SectionImage key={`${section.id}-top-${image.file}-${idx}`} image={image} dark={dark} />
            ))}
          {section.steps?.length ? (
            <ol className="mt-3 list-decimal space-y-3 pl-5 marker:font-semibold marker:text-primary-text sm:pl-6">
              {section.steps.map((step, index) => (
                <li
                  key={index}
                  className="min-w-0 break-words pl-1 text-sm leading-relaxed sm:text-base"
                >
                  <p className="break-words">{step}</p>
                  {section.images
                    ?.filter((image) => image.afterStep === index + 1)
                    .map((image, imgIdx) => (
                      <SectionImage
                        key={`${section.id}-step-${index + 1}-${image.file}-${imgIdx}`}
                        image={image}
                        dark={dark}
                      />
                    ))}
                </li>
              ))}
            </ol>
          ) : null}
        </section>
      ))}

      {related.length ? (
        <nav aria-label="Hướng dẫn liên quan" className="rounded-xl border bg-card p-3.5 sm:p-4">
          <h2 className="font-semibold">Hướng dẫn liên quan</h2>
          <ul className="mt-2 space-y-1">
            {related.map((item) => (
              <li key={item.id} className="min-w-0">
                <Link
                  to={`${HANDBOOK_PATH}/${item.id}`}
                  state={state}
                  className="inline-block break-words py-1.5 text-sm text-primary-text hover:underline"
                >
                  {item.title}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
    </article>
  );
}

export function HandbookPage() {
  const { articleId } = useParams();
  const { state } = useLocation();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [surfaceChoice, setSurfaceChoice] = useState<HandbookSurfaceChoiceValue>(
    readStoredHandbookSurfaceChoice,
  );
  const [posDeviceMode] = usePosDeviceMode();
  const viewport = useHandbookViewport();
  const user = useAuthStore((value) => value.user);
  const sessionRevision = useAuthStore((value) => value.sessionRevision);
  const { settings } = useStoreSettings();

  const enteredFromTouchHub = Boolean((state as { fromTouchHub?: boolean } | null)?.fromTouchHub);
  const activeSurface = resolveActiveHandbookSurface({
    choice: surfaceChoice,
    enteredFromTouchHub,
    posDeviceMode,
    viewportWidth: viewport.width,
  });
  const isShortTouchScreen = isTouchShortViewport(viewport.height);

  const handleSurfaceChoiceChange = (next: HandbookSurfaceChoiceValue) => {
    setSurfaceChoice(next);
    writeStoredHandbookSurfaceChoice(next);
  };

  const mode = params.get('muc') === 'workflow' ? 'workflow' : 'module';
  const { data, isPending, isError, refetch } = useQuery({
    queryKey: [
      'handbook',
      user?.id,
      sessionRevision,
      user?.isSuperAdmin,
      user?.permissions,
      settings.aiAssistant.enabled,
    ],
    queryFn: ({ signal }) => getHandbook(signal),
    enabled: user !== null,
    gcTime: 0,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  });

  if (isPending) return <DelayedPageFallback label="Đang tải hướng dẫn sử dụng..." />;
  if (isError || !data) {
    return (
      <div role="alert" className="p-5">
        <p className="mb-3">Chưa tải được hướng dẫn sử dụng.</p>
        <Button variant="outline" onClick={() => void refetch()}>
          Thử lại
        </Button>
      </div>
    );
  }

  const surfaceBar = (
    <SurfaceSelectorBar
      choice={surfaceChoice}
      activeSurface={activeSurface}
      isShortTouchScreen={isShortTouchScreen}
      onChange={handleSurfaceChoiceChange}
    />
  );

  const article = data.find((item) => item.id === articleId);
  const entries = data.filter(
    (item) =>
      item.kind === mode &&
      matchesVietnameseQuery(search, ...collectHandbookArticleSearchFields(item, activeSurface)),
  );

  return (
    <div className="mx-auto w-full min-w-0 max-w-5xl px-1.5 py-3 sm:px-5 sm:py-6 md:px-7 md:py-8">
      {enteredFromTouchHub ? (
        <Link
          to="/pos/touch/hub"
          className="mb-2 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary-text hover:underline"
        >
          <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" /> Trung tâm Quản lý
        </Link>
      ) : null}

      {article ? (
        <ArticleView
          key={article.id}
          article={article}
          articles={data}
          activeSurface={activeSurface}
          surfaceBar={surfaceBar}
        />
      ) : articleId ? (
        <section className="min-w-0">
          <h1 className="break-words text-2xl font-bold">Bài hướng dẫn không khả dụng</h1>
          <Link
            to={HANDBOOK_PATH}
            state={state}
            className="mt-3 inline-flex min-h-11 items-center text-primary-text underline"
          >
            Về mục lục
          </Link>
        </section>
      ) : (
        <div className="min-w-0">
          <h1 className="break-words text-2xl font-bold tracking-tight sm:text-3xl">
            {HANDBOOK_LABEL}
          </h1>

          <div className="mt-4">{surfaceBar}</div>

          <div
            className="mt-4 flex flex-wrap items-center gap-2"
            role="group"
            aria-label="Chọn cách tra cứu"
          >
            {modes.map(({ id, label, Icon }) => (
              <Button
                key={id}
                variant={mode === id ? 'default' : 'outline'}
                aria-pressed={mode === id}
                onClick={() => setParams({ muc: id }, { state })}
                className="h-auto min-h-11 whitespace-normal py-2"
              >
                <Icon className="mr-2 h-4 w-4 shrink-0" aria-hidden="true" />
                {label}
              </Button>
            ))}
          </div>

          <div className="relative mt-4 max-w-lg">
            <label className="block">
              <span className="sr-only">Tìm trong hướng dẫn</span>
              <Search
                className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Tìm nút, màn hình hoặc thao tác"
                className="min-h-11 w-full rounded-md border bg-background py-2 pl-9 pr-10 text-base placeholder:text-muted-foreground"
              />
            </label>
            {search ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Xoá từ khoá tìm kiếm"
                onClick={() => setSearch('')}
                className="absolute right-1 top-1 h-9 w-9 text-muted-foreground hover:text-foreground"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            ) : null}
          </div>

          {entries.length ? (
            <ul className="mt-5 grid gap-3 sm:grid-cols-2">
              {entries.map((entry) => (
                <li key={entry.id} className="min-w-0">
                  <Link
                    to={`${HANDBOOK_PATH}/${entry.id}`}
                    state={state}
                    className="group flex h-full items-start gap-3 rounded-xl border bg-card p-3.5 hover:border-primary/50 sm:p-4"
                  >
                    <div className="min-w-0 flex-1">
                      <h2 className="break-words font-semibold group-hover:text-primary-text">
                        {entry.title}
                      </h2>
                      <p className="mt-1 break-words text-sm leading-relaxed text-muted-foreground">
                        {entry.summary}
                      </p>
                    </div>
                    <ArrowRight
                      className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-5 text-muted-foreground" role="status">
              {data.length
                ? 'Không tìm thấy bài phù hợp.'
                : 'Chưa có bài hướng dẫn dành cho tài khoản này.'}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

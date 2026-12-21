#!/usr/bin/env bash
# Exercise the deployment script without a daemon, including failures after up.
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
export PATH="$tmp:$PATH" TRACE="$tmp/trace" SCENARIO
export API="sha256:$(printf '%064d' 1)" WEB="sha256:$(printf '%064d' 2)"
unset FNB_EXPECTED_API_ID FNB_EXPECTED_WEB_ID
cat >"$tmp/docker" <<'MOCK'
#!/usr/bin/env bash
set -eu
echo "$*" >>"$TRACE"
if [[ $1 == compose ]]; then
    [[ "$2 $3 $4 $5 $6 $7" == '-p lab -f base -f overlay' ]] || exit 90
    shift 7
fi
case "$1 $2" in
    'config --no-env-resolution')
        echo '{"name":"lab","services":{"api-server":{"image":"release:api"},"caddy":{}}}' ;;
    'image inspect')
        case "$5" in
            release:api|"$API") echo "$API" ;;
            lab-caddy)
                if [[ $SCENARIO == retag ]] && grep -q '^run ' "$TRACE"; then echo "$API"; else echo "$WEB"; fi ;;
            *) exit 91 ;;
        esac ;;
    'run --rm') cat >/dev/null ;;
    'up -d') [[ $SCENARIO != up-failed ]] ;;
    'ps --all')
        case "$4" in
            api-server) echo aaaaaaaaaaaa ;;
            caddy)
                case "$SCENARIO" in
                    missing) exit 0 ;;
                    multiple) echo cccccccccccc ;;
                    ps-failed) exit 1 ;;
                esac
                echo bbbbbbbbbbbb ;;
            *) exit 92 ;;
        esac ;;
    'container inspect')
        case "$5" in
            aaaaaaaaaaaa)
                case "$SCENARIO" in
                    wrong-api) echo "running $WEB" ;;
                    inspect-failed) exit 1 ;;
                    *) echo "running $API" ;;
                esac ;;
            bbbbbbbbbbbb)
                case "$SCENARIO" in
                    wrong-web) echo "running $API" ;;
                    stopped) echo "exited $WEB" ;;
                    *) echo "running $WEB" ;;
                esac ;;
            *) exit 93 ;;
        esac ;;
    *) exit 94 ;;
esac
MOCK
chmod +x "$tmp/docker"
for SCENARIO in valid pinned incomplete stale retag up-failed wrong-api wrong-web missing multiple stopped ps-failed inspect-failed; do
    : >"$TRACE"
    unset FNB_EXPECTED_API_ID FNB_EXPECTED_WEB_ID
    case "$SCENARIO" in
        pinned) export FNB_EXPECTED_API_ID="$API" FNB_EXPECTED_WEB_ID="$WEB" ;;
        incomplete) export FNB_EXPECTED_API_ID="$API" ;;
        stale) export FNB_EXPECTED_API_ID="$API" FNB_EXPECTED_WEB_ID="$API" ;;
    esac
    echo "Testing $SCENARIO"
    result=0
    bash "$(dirname "$0")/../start-web-api.sh" -p lab -f base -f overlay >"$tmp/output" 2>&1 || result=$?
    case "$SCENARIO" in
        valid|pinned) [[ $result == 0 ]] ;;
        incomplete|stale|retag)
            [[ $result != 0 ]]
            if grep -q ' up ' "$TRACE"; then exit 1; fi
            grep -Eq 'approved API and Web|changed during preflight' "$tmp/output" ;;
        up-failed)
            [[ $result != 0 ]]
            grep -q ' up ' "$TRACE"
            if grep -q ' ps ' "$TRACE"; then exit 1; fi ;;
        *)
            [[ $result != 0 ]]
            grep -q 'Post-deployment verification failed' "$tmp/output"
            grep -q 'ps --all --quiet api-server' "$TRACE"
            grep -q 'ps --all --quiet caddy' "$TRACE" ;;
    esac
done

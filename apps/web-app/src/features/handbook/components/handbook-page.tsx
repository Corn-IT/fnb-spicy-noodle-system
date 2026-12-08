import {
  HandbookSurface,
  collectHandbookArticleSearchFields,
  handbookSectionSlug,
  resolveHandbookSection,
  type HandbookArticle,
  type HandbookImage,
  type HandbookSurface as HandbookSurfaceValue,
} from '@fnb/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, BookOpen, Info, ListChecks, Search, X, ZoomIn } from 'lucide-react';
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
  isTouchShortViewport,
  resolveArticleEffectiveSurface,
  resolveAutoHandbookSurface,
  useHandbookViewport,
} from '../utils/handbook-surface';
import { HandbookImageDialog } from './handbook-image-dialog';

const modes = [
  { id: 'module', label: 'Theo phân hệ', Icon: BookOpen },
  { id: 'workflow', label: 'Theo công việc', Icon: ListChecks },
] as const;

function getFigureSizeClass(width?: number, height?: number, inStep?: boolean): string {
  const isCompactPhone =
    width !== undefined &&
    (width <= 460 || (height !== undefined && height > width * 1.15 && width <= 560));
  if (isCompactPhone) {
    return inStep ? 'sm:max-w-[27rem]' : 'max-w-[27rem]';
  }
  if (width !== undefined && width <= 780) {
    return inStep ? 'sm:max-w-2xl' : 'max-w-2xl';
  }
  return inStep ? 'sm:max-w-4xl' : 'max-w-4xl';
}

function SectionImage({
  image,
  dark,
  activeSurface,
  inStep = false,
}: {
  image: HandbookImage;
  dark: boolean;
  activeSurface: HandbookSurfaceValue;
  inStep?: boolean;
}) {
  const file = dark && image.darkFile ? image.darkFile : image.file;
  const figure = useRef<HTMLElement>(null);
  const illustrationHeight = useRef<number>(undefined);
  const [inRange, setInRange] = useState(false);
  const [loaded, setLoaded] = useState<{ file: string; url: string }>();
  const [loadedDims, setLoadedDims] = useState<{ w: number; h: number }>();
  const [failedFile, setFailedFile] = useState<string>();
  const src = loaded?.file === file ? loaded.url : undefined;
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const naturalW = image.width ?? loadedDims?.w;
  const naturalH = image.height ?? loadedDims?.h;
  const sizeClass = getFigureSizeClass(naturalW, naturalH, inStep);
  const showSourceBadge = Boolean(image.sourceSurface && image.sourceSurface !== activeSurface);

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
      className={cn(
        'my-4 overflow-hidden rounded-xl border bg-card sm:my-5',
        inStep
          ? 'max-sm:-ml-6 max-sm:mr-0 max-sm:w-[calc(100%+1.5rem)] max-sm:max-w-[calc(100%+1.5rem)] sm:mx-auto sm:w-full'
          : 'mx-auto w-full',
        sizeClass,
      )}
    >
      {src ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={`Phóng to ảnh. ${image.alt}`}
          className="flex w-full cursor-zoom-in flex-col items-center bg-muted/45 p-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-2.5"
        >
          <img
            src={src}
            alt={image.alt}
            className="mx-auto h-auto max-h-[34rem] max-w-full rounded-sm object-contain"
            onLoad={(event) => {
              illustrationHeight.current = event.currentTarget.clientHeight;
              if (event.currentTarget.naturalWidth > 1 && event.currentTarget.naturalHeight > 1) {
                setLoadedDims({
                  w: event.currentTarget.naturalWidth,
                  h: event.currentTarget.naturalHeight,
                });
              }
            }}
          />
          <span className="mt-1.5 inline-flex items-center gap-1 rounded-full border bg-background/90 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
            <ZoomIn className="h-3 w-3 shrink-0" aria-hidden="true" />
            Phóng to
          </span>
        </button>
      ) : (
        <div
          className="flex min-h-28 max-h-[34rem] w-full items-center justify-center gap-2 bg-muted/30 p-4 text-sm text-muted-foreground"
          style={{
            minHeight: illustrationHeight.current,
            aspectRatio: naturalW && naturalH ? `${naturalW} / ${naturalH}` : undefined,
          }}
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
        {showSourceBadge && image.sourceSurface ? (
          <p
            data-testid="handbook-image-source-badge"
            className="mb-1.5 inline-flex items-center rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900 dark:text-amber-200"
          >
            Minh hoạ từ {HANDBOOK_SURFACE_LABELS[image.sourceSurface]}
          </p>
        ) : null}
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
}: {
  article: HandbookArticle;
  articles: HandbookArticle[];
  activeSurface: HandbookSurfaceValue;
}) {
  const { hash, state } = useLocation();
  const dark = useContext(ThemeModeContext) === 'dark';
  const effectiveSurface = resolveArticleEffectiveSurface(article.fixedSurface, activeSurface);

  const sections = useMemo(() => {
    const sectionCounts = new Map<string, number>();
    return article.sections.map((section) => {
      const key = handbookSectionSlug(section.title);
      const count = (sectionCounts.get(key) ?? 0) + 1;
      sectionCounts.set(key, count);
      const resolved = resolveHandbookSection(section, effectiveSurface);
      return {
        ...resolved,
        id: section.anchor ?? (count === 1 ? `muc-${key}` : `muc-${key}-${count}`),
      };
    });
  }, [article.sections, effectiveSurface]);

  const related = (article.related ?? []).flatMap((id) => articles.filter((item) => item.id === id));

  useEffect(() => {
    const target = hash ? document.getElementById(hash.slice(1)) : null;
    (target ?? document.getElementById('handbook-article'))?.scrollIntoView({ block: 'start' });
  }, [hash, article.id]);

  return (
    <article
      id="handbook-article"
      data-active-surface={effectiveSurface}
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
              <p className="min-w-0 flex-1 break-words">{section.availabilityNote}</p>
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
              <SectionImage
                key={`${section.id}-top-${image.file}-${idx}`}
                image={image}
                dark={dark}
                activeSurface={section.resolvedSurface}
              />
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
                        activeSurface={section.resolvedSurface}
                        inStep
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
  const [posDeviceMode] = usePosDeviceMode();
  const viewport = useHandbookViewport();
  const user = useAuthStore((value) => value.user);
  const sessionRevision = useAuthStore((value) => value.sessionRevision);
  const { settings } = useStoreSettings();

  const enteredFromTouchHub = Boolean((state as { fromTouchHub?: boolean } | null)?.fromTouchHub);
  const activeSurface = resolveAutoHandbookSurface({
    enteredFromTouchHub,
    posDeviceMode,
    viewportWidth: viewport.width,
  });
  const isShortTouchScreen = isTouchShortViewport(viewport.height);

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

  const article = data.find((item) => item.id === articleId);
  const rootSurface = resolveArticleEffectiveSurface(article?.fixedSurface, activeSurface);
  const entries = data.filter(
    (item) =>
      item.kind === mode &&
      matchesVietnameseQuery(search, ...collectHandbookArticleSearchFields(item, activeSurface)),
  );

  return (
    <div
      data-testid="handbook-root"
      data-active-surface={rootSurface}
      data-touch-short={rootSurface === HandbookSurface.TOUCH && isShortTouchScreen ? 'true' : 'false'}
      className="mx-auto w-full min-w-0 max-w-5xl px-1.5 py-3 sm:px-5 sm:py-6 md:px-7 md:py-8"
    >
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

import { handbookSectionSlug, type HandbookArticle, type HandbookImage } from '@fnb/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, BookOpen, ListChecks, Search } from 'lucide-react';
import { useContext, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';

import { DelayedPageFallback } from '@/components/loading';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useStoreSettings } from '@/hooks/use-store-settings';
import { HANDBOOK_LABEL, HANDBOOK_PATH } from '@/lib/app-navigation';
import { ThemeModeContext } from '@/lib/theme-mode-context';
import { useAuthStore } from '@/stores/auth.store';
import { matchesVietnameseQuery } from '@/utils/search';
import { getHandbook, getHandbookImage } from '../api/handbook.api';

const modes = [
  { id: 'module', label: 'Theo phân hệ', Icon: BookOpen },
  { id: 'workflow', label: 'Theo công việc', Icon: ListChecks },
] as const;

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
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      setInRange(true);
      observer.disconnect();
    }, { rootMargin: '360px 0px' });
    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!inRange) return;
    const controller = new AbortController();
    setLoaded(undefined);
    setFailedFile(undefined);
    let url: string | undefined;
    void getHandbookImage(file, controller.signal).then((blob) => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setLoaded({ file, url });
    }).catch(() => {
      if (!controller.signal.aborted) setFailedFile(file);
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [file, attempt, inRange]);

  return (
    <figure ref={figure} className="mx-auto my-5 max-w-5xl overflow-hidden rounded-xl border bg-card">
      {src ? (
        <button type="button" onClick={() => setOpen(true)} aria-label={`Phóng to ảnh. ${image.alt}`}
          className="block w-full cursor-zoom-in bg-muted/60">
          <img
            src={src}
            alt={image.alt}
            className="mx-auto max-h-[36rem] max-w-full object-contain"
            onLoad={(event) => { illustrationHeight.current = event.currentTarget.clientHeight; }}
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
              <Button size="sm" variant="outline" onClick={() => {
                setAttempt((count) => count + 1);
              }}>Thử lại</Button>
            </>
          ) : inRange ? 'Đang tải ảnh…' : null}
        </div>
      )}
      <figcaption className="border-t px-4 py-4 text-center sm:px-6">
        <p className="text-base font-semibold leading-snug text-card-foreground">{image.alt}</p>
        <p className="mx-auto mt-1 max-w-[60ch] text-base leading-relaxed text-card-foreground/85">
          {image.caption}
        </p>
      </figcaption>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90dvh] max-w-[95vw] overflow-auto sm:max-w-6xl">
          <DialogTitle className="text-center leading-snug">{image.alt}</DialogTitle>
          {src ? <img src={src} alt={image.alt} className="mx-auto max-w-full" /> : null}
          <DialogDescription className="mx-auto max-w-[60ch] text-center text-base leading-relaxed text-foreground/85">
            {image.caption}
          </DialogDescription>
        </DialogContent>
      </Dialog>
    </figure>
  );
}

function ArticleView({
  article, articles,
}: { article: HandbookArticle; articles: HandbookArticle[] }) {
  const { hash, state } = useLocation();
  const dark = useContext(ThemeModeContext) === 'dark';
  const sectionCounts = new Map<string, number>();
  const sections = article.sections.map((section) => {
    const key = handbookSectionSlug(section.title);
    const count = (sectionCounts.get(key) ?? 0) + 1;
    sectionCounts.set(key, count);
    return { ...section, id: section.anchor ?? (count === 1 ? `muc-${key}` : `muc-${key}-${count}`) };
  });
  const related = (article.related ?? []).flatMap((id) => articles.filter((item) => item.id === id));

  useEffect(() => {
    const target = hash ? document.getElementById(hash.slice(1)) : null;
    (target ?? document.getElementById('handbook-article'))?.scrollIntoView({ block: 'start' });
  }, [hash, article.id, article.sections]);

  return (
    <article id="handbook-article" className="min-w-0 scroll-mt-4 space-y-6">
      <header>
        <Link to={`${HANDBOOK_PATH}?muc=${article.kind}`} state={state}
          className="inline-flex min-h-10 items-center gap-2 text-sm font-semibold text-primary-text hover:underline">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Về mục lục
        </Link>
        <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">{article.title}</h1>
        <p className="mt-2 text-muted-foreground">{article.summary}</p>
      </header>
      {sections.length > 1 ? (
        <nav aria-label="Các mục trong bài" className="rounded-xl border bg-card p-4">
          <h2 className="font-semibold">Trong bài này</h2>
          <ul className="mt-2 grid gap-1 sm:grid-cols-2">
            {sections.map((section) => (
              <li key={section.id}>
                <Link to={`#${section.id}`} state={state}
                  className="inline-block py-1 text-sm text-primary-text hover:underline">{section.title}</Link>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
      {sections.map((section) => (
        <section id={section.id} key={section.id} className="scroll-mt-4 border-t pt-5">
          <h2 className="text-xl font-semibold">{section.title}</h2>
          {section.paragraphs.map((paragraph, index) => (
            <p key={index} className="mt-3 whitespace-pre-line break-words leading-relaxed">{paragraph}</p>
          ))}
          {section.images?.filter((image) => image.afterStep === undefined).map((image) => (
            <SectionImage key={image.file} image={image} dark={dark} />
          ))}
          {section.steps?.length ? (
            <ol className="mt-3 list-decimal space-y-3 pl-6 marker:font-semibold marker:text-primary-text">
              {section.steps.map((step, index) => (
                <li key={index} className="break-words pl-1 leading-relaxed">
                  <p>{step}</p>
                  {section.images?.filter((image) => image.afterStep === index + 1).map((image) => (
                    <SectionImage key={image.file} image={image} dark={dark} />
                  ))}
                </li>
              ))}
            </ol>
          ) : null}
        </section>
      ))}
      {related.length ? (
        <nav aria-label="Hướng dẫn liên quan" className="rounded-xl border bg-card p-4">
          <h2 className="font-semibold">Hướng dẫn liên quan</h2>
          <ul className="mt-2 space-y-1">
            {related.map((item) => (
              <li key={item.id}>
                <Link to={`${HANDBOOK_PATH}/${item.id}`} state={state}
                  className="inline-block py-1 text-sm text-primary-text hover:underline">{item.title}</Link>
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
  const user = useAuthStore((value) => value.user);
  const sessionRevision = useAuthStore((value) => value.sessionRevision);
  const { settings } = useStoreSettings();
  const mode = params.get('muc') === 'workflow' ? 'workflow' : 'module';
  const { data, isPending, isError, refetch } = useQuery({
    queryKey: ['handbook', user?.id, sessionRevision, user?.isSuperAdmin, user?.permissions, settings.aiAssistant.enabled],
    queryFn: ({ signal }) => getHandbook(signal),
    enabled: user !== null,
    gcTime: 0,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  });

  if (isPending) return <DelayedPageFallback label="Đang tải hướng dẫn sử dụng..." />;
  if (isError || !data) {
    return <div role="alert" className="p-5">
      <p className="mb-3">Chưa tải được hướng dẫn sử dụng.</p>
      <Button variant="outline" onClick={() => void refetch()}>Thử lại</Button>
    </div>;
  }

  const article = data.find((item) => item.id === articleId);
  const entries = data.filter((item) => item.kind === mode && matchesVietnameseQuery(search, item.title, item.summary,
    ...item.sections.flatMap((section) => [section.title, ...section.paragraphs, ...(section.steps ?? [])])));

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-5 sm:px-7 sm:py-8">
      {state?.fromTouchHub === true ? (
        <Link to="/pos/touch/hub" className="mb-3 inline-flex min-h-10 items-center gap-2 text-sm font-semibold text-primary-text hover:underline">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Trung tâm Quản lý
        </Link>
      ) : null}
      {article ? (
        <ArticleView key={article.id} article={article} articles={data} />
      ) : articleId ? (
        <section>
          <h1 className="text-2xl font-bold">Bài hướng dẫn không khả dụng</h1>
          <Link to={HANDBOOK_PATH} state={state} className="mt-3 inline-block text-primary-text underline">Về mục lục</Link>
        </section>
      ) : (
        <>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{HANDBOOK_LABEL}</h1>
          <div className="mt-5 flex flex-wrap items-center gap-2" role="group" aria-label="Chọn cách tra cứu">
            {modes.map(({ id, label, Icon }) => (
              <Button key={id} variant={mode === id ? 'default' : 'outline'} aria-pressed={mode === id}
                onClick={() => setParams({ muc: id }, { state })} className="min-h-11">
                <Icon className="mr-2 h-4 w-4" aria-hidden="true" />{label}
              </Button>
            ))}
          </div>
          <label className="relative mt-4 block max-w-lg">
            <span className="sr-only">Tìm trong hướng dẫn</span>
            <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <input value={search} onChange={(event) => setSearch(event.target.value)}
              placeholder="Tìm nút, màn hình hoặc thao tác"
              className="min-h-11 w-full rounded-md border bg-background py-2 pl-9 pr-3 text-base placeholder:text-muted-foreground" />
          </label>
          {entries.length ? (
            <ul className="mt-6 grid gap-3 sm:grid-cols-2">
              {entries.map((entry) => (
                <li key={entry.id}>
                  <Link to={`${HANDBOOK_PATH}/${entry.id}`} state={state}
                    className="group flex h-full items-start gap-3 rounded-xl border bg-card p-4 hover:border-primary/50">
                    <div className="min-w-0 flex-1">
                      <h2 className="font-semibold group-hover:text-primary-text">{entry.title}</h2>
                      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{entry.summary}</p>
                    </div>
                    <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-5 text-muted-foreground" role="status">
              {data.length ? 'Không tìm thấy bài phù hợp.' : 'Chưa có bài hướng dẫn dành cho tài khoản này.'}
            </p>
          )}
        </>
      )}
    </div>
  );
}

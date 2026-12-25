import { Link } from "@/i18n/navigation";
import Button from "@/components/ui/Button";
import Image from "next/image";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { urlTransform } from "@/lib/markdown/urlTransform";
import { getLocale, getTranslations } from "next-intl/server";
import {
  ArrowLeftIcon,
  ArrowPathIcon,
  CalendarIcon,
  ClockIcon,
  UserIcon,
} from "@heroicons/react/24/outline";
import type { BlogPost as BlogPostType } from "@/lib/blog";
import { formatDate } from "@/lib/utils";
import { siteConfig } from "@/config/site";
import BlogSubscriptionForm from "@/components/blog/BlogSubscriptionForm";
import PageMessages from "@/components/layout/PageMessages";

interface BlogPostProps {
  post: BlogPostType;
}

// Every post file opens with its title as "# …". The page already renders the
// title as its h1, so that line would only repeat it as a second heading.
const withoutLeadingTitle = (content: string): string =>
  content.replace(/^\s*# .+\n+/, "");

// Calculate read time
const calculateReadTime = (content: string): number => {
  const words = content.trim().split(/\s+/).length;
  return Math.ceil(words / 200);
};

export default async function BlogPost({ post }: BlogPostProps) {
  const [t, tBlog, locale] = await Promise.all([
    getTranslations("Blog.post"),
    getTranslations("Blog"),
    getLocale(),
  ]);
  const dateOptions = { month: "long", timeZone: "UTC", locale } as const;

  return (
    <section className="relative isolate overflow-hidden py-24 sm:py-32 bg-linear-to-b from-gray-900 via-gray-900/95 to-gray-900 min-h-screen">
      {/* Background decoration */}
      <div className="absolute inset-0 -z-10">
        <div className="absolute inset-0 bg-[url('/grid.svg')] bg-center opacity-10"></div>
        <div className="absolute top-0 -left-4 w-96 h-96 rounded-full bg-radial from-gold/10 to-transparent to-70%"></div>
        <div className="absolute bottom-0 -right-4 w-96 h-96 rounded-full bg-radial from-gold/10 to-transparent to-70%"></div>
      </div>

      <div className="mx-auto max-w-4xl px-6 lg:px-8">
        {/* Back Button */}
        <div className="mb-8 animate-enter">
          <Link
            href="/blog"
            className="inline-flex items-center gap-2 px-4 py-2 bg-gray-800 hover:bg-gray-700 text-white rounded-lg transition-colors border border-gray-600 font-inter text-sm"
          >
            <ArrowLeftIcon className="w-4 h-4" />
            {t("backToBlog")}
          </Link>
        </div>

        {/* Article Header */}
        <article
          className="bg-linear-to-br from-gray-800/50 to-gray-900/50 rounded-2xl border border-gray-700/50 overflow-hidden animate-enter [animation-delay:100ms]"
        >
          {/* Featured image: the post's own, or the brand card. Shown at its
              native 1200×630 ratio so nothing is cropped. */}
          <div className="relative aspect-[1200/630] overflow-hidden bg-[#080808] border-b border-gray-700/50">
            <Image
              src={post.image || siteConfig.defaultOgImg}
              alt={post.image ? post.title : siteConfig.siteName}
              fill
              sizes="(max-width: 768px) 100vw, 896px"
              className="object-cover"
              priority
            />
          </div>

          <div className="p-8 md:p-12">
            {/* Tags */}
            {post.tags && post.tags.length > 0 && (
              <div className="flex flex-wrap gap-2 mb-6">
                {post.tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-gold/10 text-gold border border-gold/20 font-inter"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}

            {/* Title */}
            <h1 className="text-4xl md:text-5xl text-gold font-iceland mb-6 leading-tight">
              {post.title}
            </h1>

            {/* Description */}
            <p className="text-xl text-white/80 font-inter leading-relaxed mb-6">
              {post.description}
            </p>

            {/* Meta information */}
            <div className="flex flex-wrap items-center gap-6 text-sm text-white/60 font-inter pb-8 border-b border-gray-700/50">
              <div className="flex items-center gap-2">
                <UserIcon className="w-5 h-5" />
                <span>{post.author}</span>
              </div>
              <div className="flex items-center gap-2">
                <CalendarIcon className="w-5 h-5" />
                <time dateTime={post.date}>{formatDate(post.date, dateOptions)}</time>
              </div>
              {post.updated && (
                <div className="flex items-center gap-2">
                  <ArrowPathIcon className="w-5 h-5" />
                  <span>
                    {t.rich("updated", {
                      date: () => (
                        <time dateTime={post.updated}>{formatDate(post.updated!, dateOptions)}</time>
                      ),
                    })}
                  </span>
                </div>
              )}
              <div className="flex items-center gap-2">
                <ClockIcon className="w-5 h-5" />
                <span>{tBlog("readTime", { minutes: calculateReadTime(post.content) })}</span>
              </div>
            </div>

            <PageMessages namespaces={["BlogSubscribe"]}>
              {/* Mid-Post Subscription CTA */}
              <div className="mt-8 p-6 bg-gray-800/50 border border-gold/20 rounded-xl">
                <p className="text-gold font-inter font-semibold text-lg mb-2">{t("enjoying")}</p>
                <p className="text-gray-400 text-sm font-inter mb-4">{t("notify")}</p>
                <BlogSubscriptionForm titleAs="p" />
              </div>

              {/* Article Content */}
              <div className="prose prose-invert prose-lg max-w-none mt-8">
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  urlTransform={urlTransform}
                  components={{
                    // The post title is already the page h1
                    h1: ({ children }) => (
                      <h2 className="text-3xl text-gold font-iceland mt-8 mb-4">
                        {children}
                      </h2>
                    ),
                    h2: ({ children }) => (
                      <h2 className="text-2xl text-gold font-iceland mt-8 mb-4">
                        {children}
                      </h2>
                    ),
                    h3: ({ children }) => (
                      <h3 className="text-xl text-gold/90 font-inter font-semibold mt-6 mb-3">
                        {children}
                      </h3>
                    ),
                    h4: ({ children }) => (
                      <h4 className="text-lg text-gold/80 font-inter font-semibold mt-4 mb-2">
                        {children}
                      </h4>
                    ),
                    p: ({ children }) => (
                      <p className="text-white/80 leading-relaxed mb-4 font-inter">
                        {children}
                      </p>
                    ),
                    a: ({ href, children }) => (
                      <a
                        href={href}
                        className="text-gold hover:text-gold/80 underline transition-colors font-inter"
                        target={href?.startsWith("http") ? "_blank" : undefined}
                        rel={
                          href?.startsWith("http")
                            ? "noopener noreferrer"
                            : undefined
                        }
                      >
                        {children}
                      </a>
                    ),
                    ul: ({ children }) => (
                      <ul className="list-disc list-inside text-white/80 mb-4 space-y-2 font-inter">
                        {children}
                      </ul>
                    ),
                    ol: ({ children }) => (
                      <ol className="list-decimal list-inside text-white/80 mb-4 space-y-2 font-inter">
                        {children}
                      </ol>
                    ),
                    li: ({ children }) => (
                      <li className="text-white/80 font-inter">{children}</li>
                    ),
                    blockquote: ({ children }) => (
                      <blockquote className="border-l-4 border-gold/50 pl-4 py-2 my-4 bg-gold/5 rounded-r-lg italic text-white/70 font-inter">
                        {children}
                      </blockquote>
                    ),
                    code: ({ children }) => (
                      <code className="bg-gray-800 px-2 py-1 rounded-sm text-gold text-sm font-mono">
                        {children}
                      </code>
                    ),
                    // Focusable so the keyboard can scroll long lines
                    pre: ({ children }) => (
                      <pre tabIndex={0} className="bg-gray-800 p-4 rounded-lg overflow-x-auto mb-4 border border-gray-700">
                        {children}
                      </pre>
                    ),
                    strong: ({ children }) => (
                      <strong className="font-bold text-white font-inter">
                        {children}
                      </strong>
                    ),
                    em: ({ children }) => (
                      <em className="italic text-white/90 font-inter">
                        {children}
                      </em>
                    ),
                    hr: () => <hr className="border-gray-700 my-8" />,
                    table: ({ children }) => (
                      <div tabIndex={0} className="overflow-x-auto my-6">
                        <table className="min-w-full border border-gray-700 rounded-lg overflow-hidden">
                          {children}
                        </table>
                      </div>
                    ),
                    thead: ({ children }) => (
                      <thead className="bg-gray-800">{children}</thead>
                    ),
                    tbody: ({ children }) => (
                      <tbody className="divide-y divide-gray-700">{children}</tbody>
                    ),
                    tr: ({ children }) => (
                      <tr className="bg-gray-800/50 hover:bg-gray-800/70 transition-colors">
                        {children}
                      </tr>
                    ),
                    th: ({ children }) => (
                      <th className="px-4 py-3 text-left text-gold font-semibold font-inter border-b border-gray-700">
                        {children}
                      </th>
                    ),
                    td: ({ children }) => (
                      <td className="px-4 py-3 text-white/80 font-inter">
                        {children}
                      </td>
                    ),
                    // Handle GFM task list checkboxes for accessibility
                    input: ({ type, checked, disabled }) => {
                      if (type === "checkbox") {
                        return (
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={disabled}
                            readOnly
                            aria-label={t(checked ? "taskDone" : "taskPending")}
                            className="mr-2 accent-gold"
                          />
                        );
                      }
                      return <input type={type} />;
                    },
                  }}
                >
                  {withoutLeadingTitle(post.content)}
                </ReactMarkdown>
              </div>

              {/* Call to Action */}
              <div className="mt-12 p-8 bg-linear-to-r from-gold/10 to-gold/5 rounded-xl border border-gold/20">
                <h3 className="text-2xl text-gold font-iceland mb-3">{t("ctaTitle")}</h3>
                <p className="text-white/70 font-inter mb-6">{t("ctaText")}</p>
                <Button href={{ pathname: "/", hash: "contact" }}>{t("ctaButton")}</Button>
              </div>

              {/* Blog Subscription */}
              <div className="mt-8">
                <BlogSubscriptionForm />
              </div>
            </PageMessages>
          </div>
        </article>
      </div>
    </section>
  );
}

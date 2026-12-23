import Markdown from "react-markdown";
import type { Components } from "react-markdown";
import remarkGfm from "remark-gfm";

const linkClass =
  "text-primary font-medium underline underline-offset-4 hover:opacity-80";

// react-markdown shows raw HTML as text and blanks unsafe URLs
// (`javascript:` and the like); neither default may be overridden here.
const components: Components = {
  a: ({ node: _node, href, children, ...props }) => {
    if (href === undefined || href === "") {
      return <span>{children}</span>;
    }
    const staysHere = /^(?:#|\/(?![/\\]))/.test(href);
    return (
      <a
        {...props}
        href={href}
        className={linkClass}
        target={staysHere ? undefined : "_blank"}
        rel={staysHere ? undefined : "noopener noreferrer"}
      >
        {children}
      </a>
    );
  },
  img: ({ node: _node, src, alt, ...props }) =>
    typeof src === "string" && src !== "" ? (
      // Addresses typed by authors; next/image needs a list of allowed hosts.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        {...props}
        src={src}
        alt={alt ?? ""}
        loading="lazy"
        referrerPolicy="no-referrer"
        className="h-auto max-w-full rounded-md"
      />
    ) : null,
  table: ({ node: _node, ...props }) => (
    <div className="overflow-x-auto">
      <table {...props} className="w-full border-collapse text-left" />
    </div>
  ),
  // The page already has its own h1.
  h1: ({ node: _node, children, ...props }) => (
    <h2 {...props} className="pt-2 text-xl font-semibold">
      {children}
    </h2>
  ),
  h2: ({ node: _node, children, ...props }) => (
    <h2 {...props} className="pt-2 text-lg font-semibold">
      {children}
    </h2>
  ),
  h3: ({ node: _node, children, ...props }) => (
    <h3 {...props} className="pt-1 text-base font-semibold">
      {children}
    </h3>
  ),
};

export function MarkdownContent({ content }: { content: string }) {
  return (
    <div className="[&_blockquote]:text-muted-foreground [&_code]:bg-muted [&_pre]:bg-muted min-w-0 space-y-3 text-sm leading-relaxed wrap-break-word [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_code]:rounded [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_hr]:my-4 [&_li]:my-1 [&_ol]:list-decimal [&_ol]:pl-6 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_td]:border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:px-2 [&_th]:py-1 [&_ul]:list-disc [&_ul]:pl-6 [&_ul.contains-task-list]:list-none [&_ul.contains-task-list]:pl-1">
      <Markdown remarkPlugins={[remarkGfm]} components={components}>
        {content}
      </Markdown>
    </div>
  );
}

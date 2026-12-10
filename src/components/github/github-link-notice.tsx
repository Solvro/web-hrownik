"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { toast } from "sonner";

const MESSAGES: Partial<
  Record<string, { type: "success" | "error"; text: string }>
> = {
  linked: { type: "success", text: "Konto GitHub zostało połączone." },
  same: { type: "success", text: "To konto GitHub jest już połączone." },
  swap: {
    type: "success",
    text: "Prośba o zmianę konta GitHub czeka na zatwierdzenie przez zarząd.",
  },
  taken: {
    type: "error",
    text: "To konto GitHub jest już powiązane z inną osobą. Skontaktuj się z zarządem.",
  },
  denied: {
    type: "error",
    text: "Nie udzielono zgody na GitHubie, więc konto nie zostało połączone.",
  },
  error: {
    type: "error",
    text: "Nie udało się połączyć konta GitHub. Spróbuj ponownie za chwilę.",
  },
};

/** Shows the result of "Połącz GitHub" once and clears it from the URL. */
export function GithubLinkNotice({ result }: { result: string | undefined }) {
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    // eslint-disable-next-line react-you-might-not-need-an-effect/no-event-handler
    if (result === undefined) {
      return;
    }
    const message = MESSAGES[result];
    // eslint-disable-next-line react-you-might-not-need-an-effect/no-event-handler
    if (message !== undefined) {
      if (message.type === "success") {
        toast.success(message.text);
      } else {
        toast.error(message.text);
      }
    }
    router.replace(pathname);
  }, [result, router, pathname]);
  return null;
}

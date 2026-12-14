"use client";

import { UnexpectedErrorState } from "@/components/unexpected-error-state";

import "./globals.css";

export default function GlobalError(props: {
  error: unknown;
  retry: () => void;
}) {
  return (
    <html lang="pl">
      <head>
        <title>Nie udało się wyświetlić strony | HRownik</title>
      </head>
      <body className="bg-background text-foreground font-sans antialiased">
        <UnexpectedErrorState {...props} />
      </body>
    </html>
  );
}

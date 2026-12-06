import { House } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

export function NotFoundState() {
  return (
    <Card className="w-full max-w-md py-0">
      <Empty className="gap-6 px-5 py-9 sm:px-8 sm:py-12">
        <EmptyHeader>
          <EmptyMedia
            aria-hidden="true"
            className="text-muted-foreground font-mono text-5xl leading-none font-semibold tracking-tight sm:text-6xl"
          >
            404
          </EmptyMedia>
          <EmptyTitle asChild className="text-2xl font-semibold sm:text-3xl">
            <h1>Nie znaleziono strony</h1>
          </EmptyTitle>
          <EmptyDescription className="max-w-xs">
            Sprawdź, czy adres strony jest poprawny.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button
            asChild
            size="lg"
            className="focus-visible:outline-foreground h-auto min-h-11 max-w-full py-2 whitespace-normal focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid"
          >
            <Link href="/" prefetch={false}>
              <House data-icon="inline-start" aria-hidden="true" />
              Wróć na stronę główną
            </Link>
          </Button>
        </EmptyContent>
      </Empty>
    </Card>
  );
}

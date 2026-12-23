"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { env } from "@/env";

const baseUrl = `${env.NEXT_PUBLIC_APP_URL}/api/v1`;

const snippets = {
  curl: String.raw`curl "${baseUrl}/members" \
  -H "Authorization: Bearer TWÓJ_KLUCZ_API"`,
  node: `const response = await fetch("${baseUrl}/members", {
  headers: {
    Authorization: \`Bearer \${process.env.HROWNIK_API_KEY}\`,
  },
});
const { data } = await response.json();`,
  claudeCode: String.raw`claude mcp add --transport http hrownik ${baseUrl}/mcp \
  --header "Authorization: Bearer TWÓJ_KLUCZ_API"`,
  mcpJson: JSON.stringify(
    {
      mcpServers: {
        hrownik: {
          type: "http",
          url: `${baseUrl}/mcp`,
          headers: { Authorization: "Bearer TWÓJ_KLUCZ_API" },
        },
      },
    },
    null,
    2,
  ),
} as const;

export function ApiKeySnippetsCard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Jak używać</CardTitle>
        <CardDescription>
          Klucz wysyłasz w nagłówku Authorization. Dane odczytasz z /members,
          /projects, /sections, /boards i /roles, a dane do publikacji na
          stronie z /public/team. Opis pól do zapisu zwraca /commands. Klucz z
          dostępem do zapisu może też dodawać (POST) i zmieniać (PATCH) dane.
          Asystenta AI podłączysz przez MCP.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Tabs defaultValue="curl">
          <TabsList>
            <TabsTrigger value="curl">curl</TabsTrigger>
            <TabsTrigger value="node">Node.js</TabsTrigger>
            <TabsTrigger value="mcp">MCP</TabsTrigger>
          </TabsList>
          <TabsContent value="curl">
            <SnippetBlock code={snippets.curl} />
          </TabsContent>
          <TabsContent value="node">
            <SnippetBlock code={snippets.node} />
          </TabsContent>
          <TabsContent value="mcp" className="space-y-3">
            <p className="text-muted-foreground text-sm">
              Asystent z kluczem do odczytu odpowie na pytania o członków,
              sekcje i projekty. Z kluczem do zapisu może też wprowadzać zmiany
              w Twoim imieniu.
            </p>
            <p className="text-sm font-medium">Claude Code</p>
            <SnippetBlock code={snippets.claudeCode} />
            <p className="text-sm font-medium">
              Inne programy, np. Cursor (plik konfiguracji MCP)
            </p>
            <SnippetBlock code={snippets.mcpJson} />
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}

function SnippetBlock({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => {
      setCopied(false);
    }, 2000);
  }

  return (
    <div className="relative">
      <pre className="bg-muted rounded-md border p-3 pr-10 text-xs break-all whitespace-pre-wrap">
        <code>{code}</code>
      </pre>
      <Button
        type="button"
        variant="outline"
        size="icon-sm"
        className="absolute top-2 right-2"
        onClick={() => void copy()}
        aria-label="Skopiuj fragment kodu"
      >
        {copied ? <Check /> : <Copy />}
      </Button>
    </div>
  );
}

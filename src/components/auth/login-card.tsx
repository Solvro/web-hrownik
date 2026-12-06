import Image from "next/image";
import type { ReactNode } from "react";

import logoMono from "@/assets/logo-mono.svg";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

const logoMonoSource = logoMono as unknown as string;

export function LoginCard({
  children,
  description,
}: {
  children: ReactNode;
  description: string;
}) {
  return (
    <div className="flex flex-1 items-center justify-center px-4 py-6 sm:px-6">
      <Card className="bg-background w-full max-w-sm">
        <CardHeader className="flex flex-col items-center gap-3 text-center">
          <Image src={logoMonoSource} alt="" className="size-10" />
          <div className="grid gap-1">
            <CardTitle className="text-xl">
              <h1>Zaloguj się do HRownika</h1>
            </CardTitle>
            <CardDescription>{description}</CardDescription>
          </div>
        </CardHeader>
        <CardContent className="space-y-5">{children}</CardContent>
      </Card>
    </div>
  );
}

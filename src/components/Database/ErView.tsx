import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { dbApi, type ErSchema } from "@/lib/tauri";
import { ErDiagram } from "./ErDiagram";

interface ErViewProps {
  connId: string | null;
  database: string | null;
}

function toMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === "string") return e;
  return String(e);
}

/** ER 视图容器：拉取整库 schema，处理加载 / 错误 / 空 / 成功四态 */
export function ErView({ connId, database }: ErViewProps) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [schema, setSchema] = useState<ErSchema | null>(null);

  useEffect(() => {
    if (!connId || !database) {
      setSchema(null);
      setError(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    dbApi
      .getErSchema(connId, database)
      .then((s) => {
        if (!cancelled) setSchema(s);
      })
      .catch((e) => {
        if (!cancelled) setError(toMessage(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [connId, database]);

  if (!connId || !database) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground">
        {t("database.erNoDatabase")}
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        {t("database.erLoading")}
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center text-sm text-destructive">
        {t("database.erLoadFailed", { error })}
      </div>
    );
  }

  if (!schema || schema.tables.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground">
        {t("database.erEmpty")}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-7 shrink-0 items-center gap-3 border-b bg-card/30 px-3 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{database}</span>
        <span>{t("database.erTables", { count: schema.tables.length })}</span>
        <span>{t("database.erRelations", { count: schema.foreignKeys.length })}</span>
      </div>
      <div className="flex-1 overflow-hidden">
        <ErDiagram schema={schema} />
      </div>
    </div>
  );
}

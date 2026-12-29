"use client";

import { useState } from "react";
import { useApiList } from "@/hooks/use-api";
import { usePersistedState } from "@/lib/back-navigation";

export function usePagedList<T, Extra extends object = Record<string, unknown>>(
  resource: string | null,
  filters: Record<string, string>,
) {
  const pageSize = 25;
  const [page, setPage] = usePersistedState(`admin:${resource}:page`, 1);
  const filterKey = JSON.stringify(filters);
  const [previous, setPrevious] = useState(filterKey);
  const list = useApiList<T, Extra>(resource, { ...filters, page, pageSize });
  if (previous !== filterKey) {
    setPrevious(filterKey);
    setPage(1);
  } else if (list.raw && page > 1 && !list.rows.length) {
    setPage(Math.max(1, Math.ceil(list.total / pageSize)));
  }
  return { ...list, pageSize, pagination: { page, pageSize, total: list.total, onChange: setPage } };
}

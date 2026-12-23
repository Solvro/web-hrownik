"use client";

import { useState } from "react";

/** Independent pagination for lists that may also appear together on a page. */
export function useListPagination<T>(items: readonly T[], pageSize = 25) {
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const currentPage = Math.min(page, pageCount);

  return {
    rows: items.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    setPage,
    pagination: {
      currentPage,
      pageCount,
      pageSize,
      total: items.length,
      onPageChange: setPage,
    },
  };
}

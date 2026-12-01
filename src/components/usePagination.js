import { useMemo, useState } from "react";

// Filter the entire data set first; bound only what gets mounted on screen.
export const usePagination = (items, filterKey, pageSize = 50) => {
  const [selection, setSelection] = useState({ filterKey, page: 1 });
  if (selection.filterKey !== filterKey) setSelection({ filterKey, page: 1 });
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const page = selection.filterKey === filterKey ? Math.min(selection.page, pageCount) : 1;
  const visibleItems = useMemo(() => items.slice((page - 1) * pageSize, page * pageSize), [items, page, pageSize]);
  return {
    items: visibleItems, page, pageCount,
    setPage: (next) => setSelection({ filterKey, page: Math.max(1, Math.min(next, pageCount)) }),
  };
};

"use client";

import { CSV_MAX_BYTES } from "@/lib/constants";

/** File picker that stops oversized files before upload; the server would reject the whole request. */
export default function CsvFileInput({ id, name }: { id: string; name: string }) {
  return (
    <input
      id={id}
      name={name}
      type="file"
      accept=".csv,text/csv"
      required
      onChange={(e) => {
        const size = e.target.files?.[0]?.size ?? 0;
        e.target.setCustomValidity(size > CSV_MAX_BYTES ? "That file is too large (4 MB max)." : "");
        e.target.reportValidity();
      }}
    />
  );
}

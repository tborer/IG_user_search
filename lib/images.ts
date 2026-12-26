import sharp from "sharp";
import { db } from "./db";

/**
 * Profile images. Links from Meta and Google stop working after a while, so a
 * small copy is kept in the database. Leads marked do-not-contact or under 18
 * never have one.
 */

export type ImageSource = "meta" | "google";

const SIZE = 320;
const MAX_BYTES = 8_000_000;
const MAX_DATA_URL = 1_000_000;

// Where each source hosts its images. Nothing is fetched from instagram.com.
const HOSTS: Record<ImageSource, RegExp> = {
  meta: /(^|\.)(cdninstagram\.com|fbcdn\.net|fbsbx\.com)$/i,
  google: /(^|\.)(serpapi\.com|gstatic\.com|googleusercontent\.com)$/i,
};

async function download(url: string, source: ImageSource): Promise<Buffer | null> {
  if (source === "google" && url.length <= MAX_DATA_URL) {
    const inline = url.match(/^data:image\/[a-z+.-]+;base64,([a-z0-9+/=\s]+)$/i);
    if (inline) return Buffer.from(inline[1], "base64");
  }
  const u = new URL(url);
  if (u.protocol !== "https:" || !HOSTS[source].test(u.hostname)) return null;
  const res = await fetch(u, { cache: "no-store", signal: AbortSignal.timeout(6_000) });
  if (!res.ok || !res.body || Number(res.headers.get("content-length")) > MAX_BYTES) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > MAX_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * Saves a copy of a lead's image. Returns false when there's nothing usable;
 * it never throws, because a missing image shouldn't fail a search or lookup.
 * Meta's image is the real profile photo, so Google's never replaces it.
 */
export async function saveLeadImage(leadId: number, url: string | null | undefined, source: ImageSource): Promise<boolean> {
  if (!url) return false;
  try {
    const original = await download(url, source);
    if (!original) return false;
    // Re-encoding also rejects anything that isn't an image and drops metadata.
    const data = await sharp(original, { limitInputPixels: 40_000_000 })
      .rotate()
      .resize(SIZE, SIZE, { fit: "cover", withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer();
    const saved = await db()`
      INSERT INTO lead_images (lead_id, image_data, image_source)
      SELECT id, ${data}, ${source} FROM leads WHERE id = ${leadId} AND NOT do_not_contact
      ON CONFLICT (lead_id) DO UPDATE
        SET image_data = EXCLUDED.image_data, image_source = EXCLUDED.image_source, image_at = now()
        WHERE EXCLUDED.image_source = 'meta' OR lead_images.image_source = 'google'`;
    return saved.count > 0;
  } catch (err) {
    console.warn(`Couldn't save the ${source} image for lead ${leadId}:`, err instanceof Error ? err.message : err);
    return false;
  }
}

/** Saves Google's images for leads that don't have one yet. Returns how many were saved. */
export async function saveMissingImages(images: Map<number, string>): Promise<number> {
  if (!images.size) return 0;
  const missing = await db()<{ id: number }[]>`
    SELECT id FROM leads WHERE id IN ${db()([...images.keys()])} AND NOT do_not_contact
      AND NOT EXISTS (SELECT 1 FROM lead_images WHERE lead_id = leads.id)`;
  let saved = 0;
  for (let i = 0; i < missing.length; i += 10) {
    const results = await Promise.all(missing.slice(i, i + 10).map(({ id }) => saveLeadImage(id, images.get(id), "google")));
    saved += results.filter(Boolean).length;
  }
  return saved;
}

export type LeadImage = { image_at: Date | null; image_source: ImageSource | null };

/** Address of a lead's saved image. The time in it changes with the image, so browsers can cache it. */
export function leadImageUrl(lead: { id: number; image_at: Date | null }): string | null {
  return lead.image_at ? `/api/leads/${lead.id}/image?v=${new Date(lead.image_at).getTime()}` : null;
}

import Shell from "@/components/Shell";
import Review from "@/components/Review";
import { db } from "@/lib/db";
import { leadImageUrl, type LeadImage } from "@/lib/images";
import type { Lead } from "@/lib/leads";
import { navCounts } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function ReviewPage() {
  const [leads, counts] = await Promise.all([
    db()<(Lead & LeadImage)[]>`SELECT leads.*, image_at, image_source FROM leads LEFT JOIN lead_images ON lead_id = leads.id
                WHERE stage = 'new' AND NOT do_not_contact ORDER BY created_at ASC LIMIT 200`,
    navCounts(),
  ]);
  return (
    <Shell active="review" counts={counts}>
      <div className="page-head">
        <div>
          <h1>Review new leads</h1>
          <p className="sub">Open each profile in Instagram, then decide. Oldest first.</p>
        </div>
      </div>
      <Review
        total={counts.review}
        leads={leads.map((l) => ({
          id: l.id,
          username: l.username,
          display_name: l.display_name,
          account_type: l.account_type,
          followers: l.followers,
          bio: l.bio,
          found_on: l.found_on,
          sources: l.sources,
          image: leadImageUrl(l),
          image_source: l.image_source,
        }))}
      />
    </Shell>
  );
}

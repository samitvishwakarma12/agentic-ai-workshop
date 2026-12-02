import { config as loadEnv } from "dotenv";
import path from "node:path";
import { TRUSTED_SOURCES } from "../config/sources";
import { fetchTinyFish, TinyFishError } from "../lib/tinyfish";

loadEnv({ path: path.resolve(process.cwd(), ".env.local") });
loadEnv({ path: path.resolve(process.cwd(), ".env") });

async function main() {
  if (!process.env.TINYFISH_API_KEY) {
    console.error("Error: TINYFISH_API_KEY is not set in .env.local");
    process.exit(1);
  }

  console.log(`Testing ${TRUSTED_SOURCES.length} trusted sources with TinyFish Fetch...\n`);

  try {
    const urls = TRUSTED_SOURCES.map((s) => s.url);
    const { pages, errors } = await fetchTinyFish(urls);
    const pageMap = new Map(pages.map((p) => [p.url, p]));
    const errorMap = new Map(errors.map((e) => [e.url, e.error]));

    const rows = TRUSTED_SOURCES.map((src) => {
      const page = pageMap.get(src.url);
      const err = errorMap.get(src.url);

      if (page) {
        const chars = page.text.length;
        const status = chars >= 500 ? "ok" : "thin";
        const preview = page.text
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 120);
        return {
          name: src.name,
          status,
          chars,
          preview,
        };
      }

      return {
        name: src.name,
        status: "failed",
        chars: 0,
        preview: (err || "No response").slice(0, 120),
      };
    });

    console.table(rows);

    const okCount = rows.filter((r) => r.status === "ok").length;
    const thinCount = rows.filter((r) => r.status === "thin").length;
    const failedCount = rows.filter((r) => r.status === "failed").length;
    console.log(
      `\nSummary: ${okCount} ok, ${thinCount} thin (<500 chars), ${failedCount} failed.`
    );
  } catch (err) {
    if (err instanceof TinyFishError) {
      console.error(`TinyFish Error: ${err.friendlyMessage} (${err.message})`);
    } else {
      console.error("Unexpected error:", err);
    }
    process.exit(1);
  }
}

main();

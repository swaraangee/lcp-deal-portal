import type { Metadata } from "next";
import { VpSubmarkets } from "./VpSubmarkets";

export const metadata: Metadata = { title: "Submarket Analysis · Value Partners" };

export default async function VpSubmarketsPage({ searchParams }: { searchParams: Promise<{ area?: string | string[] }> }) {
  const { area } = await searchParams;
  return <VpSubmarkets initialArea={typeof area === "string" && area ? area : "county-36047"} />;
}

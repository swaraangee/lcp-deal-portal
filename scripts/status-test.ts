import { detectListingStatus } from "../src/lib/criteria";
const cases: [string, string, string][] = [
  ["Pain Management Practice For Sale: Has Accepted Offer", "", "Accepted Offer"],
  ["Established HVAC Company – UNDER CONTRACT", "", "Under Contract"],
  ["Licensed Home Health Care Agency (LHSCA) NY – (LOI)", "", "Under Contract"],
  ["Home Care Agency (LHCSA) – NYC & Westchester", "UNDER CONTRACT\nUNDER LOI -Home Care Agency\nPrice $33,500,000", "Under Contract"],
  ["Midwest Wellness Practice", "Under Offer\nHealthcare Midwest\nAsking Price$103,000,000", "Accepted Offer"],
  ["Morgan listing", "Pending\nRevenue $7,580,000", "Under Contract"],
  ["Security Video System Design and Manufacturer – SOLD", "", "Sold"],
  ["Patent-pending software firm", "Patent pending technology. Revenue $2M", "Available"],
  ["Commercial Janitorial Platform", "Founder has sold over 1,000 contracts. We have sold 300 businesses since 2001.", "Available"],
  ["Regional LTL Carrier", "Multi-year contracts with distributors; contract renewals pending review", "Available"],
];
let bad = 0;
for (const [t, c, want] of cases) { const got = detectListingStatus(t, c); if (got !== want) bad++; console.log(`${got === want ? "ok  " : "FAIL"} ${got.padEnd(15)} ${t}`); }
process.exit(bad ? 1 : 0);

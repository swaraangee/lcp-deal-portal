/** Email cleaning before extraction: signatures, threads, footers and repeated office addresses. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { analyzeEmail, bestBodyText } from "../src/lib/email-analyze";
import { cleanEmail, htmlToText, ignoredNote, stripEmail, type AddressHistory } from "../src/lib/email-clean";
import { extractCreFacts } from "../src/lib/vp/extract";

const HQ = "1290 Avenue of the Americas, New York, NY 10104";
const SIG = `John Smith\nExecutive Managing Director\nCushman & Wakefield\n${HQ}\nT +1 212 555 0142\njohn.smith@cushwake.com`;
const blast = (subject: string, text: string, over = {}) => ({ subject, senderName: "John Smith", senderEmail: "john.smith@cushwake.com", text, ...over });
const vp = (e: ReturnType<typeof blast>, h?: AddressHistory) => {
  const c = cleanEmail(e, h);
  return { ...c, facts: extractCreFacts(c.text, e.subject) };
};

describe("broker blasts", () => {
  it("takes the property address from the body, not the broker's office", () => {
    const r = vp(blast("Exclusive multifamily offering", `We are pleased to present a 24-unit apartment building.\n\n245 West 29th Street, New York, NY 10001\nAsking Price: $12,500,000\nCap Rate: 5.6%\n\nBest regards,\n\n${SIG}`));
    assert.match(r.facts.property ?? "", /^245 West 29th Street/);
    assert.equal(r.facts.askPrice, 12_500_000);
    assert.ok(!r.text.includes("1290"));
    assert.deepEqual(r.ignored.map((x) => [x.address, x.sender, x.why]), [[HQ, "cushwake.com", "signature"]]);
  });
  it("finds no property when the only address is the broker's office", () => {
    assert.equal(vp(blast("Off-market opportunity", `We have a new off-market offering in Queens. Please call for details.\n\nThanks,\n${SIG}`)).facts.property, null);
  });
  it("strips a signature that has no sign-off above it", () => {
    const r = vp(blast("New listing", `Mixed-use building, 12 units, asking $4,200,000.\n88 Grand Street, Brooklyn, NY 11249\n\n${SIG}`));
    assert.match(r.facts.property ?? "", /^88 Grand Street/);
    assert.ok(!r.text.includes("Cushman"));
  });
  it("keeps the broker's contact details and leaves the office out of an LCP deal", () => {
    const a = analyzeEmail({ ...blast("Commercial HVAC contractor for sale", `Commercial HVAC contractor located in Hartford, CT.\nRevenue: $8,000,000\nEBITDA: $1,400,000\n\nBest regards,\n${SIG}`), attachments: [] });
    assert.equal(a.parsed.state, "CT");
    assert.equal(a.parsed.address, null);
    assert.equal(a.parsed.email, "john.smith@cushwake.com");
    assert.equal(a.parsed.contactName, "John Smith");
    assert.match(a.parsed.workPhone ?? "", /555-0142/);
  });
});

describe("legal and unsubscribe text", () => {
  it("cuts an inline disclaimer but keeps the deal sentences around it", () => {
    const { text } = stripEmail("24-unit walk-up at 245 West 29th Street. CONFIDENTIALITY NOTICE: This email is intended solely for the addressee and may be privileged. If you are not the intended recipient, delete it. Asking price is $12,500,000.");
    assert.equal(text, "24-unit walk-up at 245 West 29th Street. Asking price is $12,500,000.");
  });
  it("cuts a multi-line disclaimer and nothing after its paragraph", () => {
    const { text, removed } = stripEmail("Two warehouses for sale.\n\nThis message and any attachments are confidential and intended only for the named recipient.\nIf you have received this email in error, please notify the sender and delete it immediately.\n\nTours start Monday.");
    assert.equal(text, "Two warehouses for sale.\n\nTours start Monday.");
    assert.ok(removed.every((r) => r.layer === "legal"));
  });
  it("doesn't mistake a request to sign an NDA for a disclaimer", () => {
    const t = "Please sign the confidentiality agreement to receive the CIM.";
    assert.equal(stripEmail(t).text, t);
  });
  it("cuts an unsubscribe footer with the firm's mailing address", () => {
    const r = vp(blast("Just listed", `Retail condo for sale, 4,500 SF, asking $3,100,000 at 410 Bedford Avenue, Brooklyn, NY 11249.\n\nCushman & Wakefield\n${HQ}\n© 2026 Cushman & Wakefield. All rights reserved.\nYou are receiving this email because you are on our distribution list.\nUnsubscribe | Update your preferences`));
    assert.match(r.facts.property ?? "", /^410 Bedford Avenue/);
    assert.ok(!/1290|Unsubscribe|distribution list/.test(r.text), r.text);
    assert.equal(r.ignored.length, 1);
  });
  it("keeps the blast under a 'view in browser | unsubscribe' line at the top", () => {
    const { text } = stripEmail("View this email in your browser | Unsubscribe\n\n410 Bedford Avenue, Brooklyn, NY 11249\nRetail condo, asking $3,100,000");
    assert.match(text, /^410 Bedford Avenue/);
  });
});

describe("threads", () => {
  const original = `250 Main Street, White Plains, NY 10601\nIndustrial building, 40,000 SF\nAsking Price: $9,750,000\n\nBest regards,\n${SIG}`;
  const headers = "From: John Smith <john.smith@cushwake.com>\nSent: Monday, January 5, 2026 9:12 AM\nTo: Dana Lee <dana@example.com>\nSubject: Industrial building";
  it("reads the deal inside a forwarded chain, without either signature", () => {
    const fwd = `FYI, worth a look.\n\nThanks,\nDana Lee\nAcquisitions Associate\nExample Partners LLC\n60 Cutter Mill Road, Great Neck, NY 11021\n516-555-0100\n\n---------- Forwarded message ---------\n${headers}\n\n${original}`;
    const r = vp(blast("Fwd: Industrial building", fwd, { senderName: "Dana Lee", senderEmail: "dana@example.com" }));
    assert.match(r.facts.property ?? "", /^250 Main Street/);
    assert.equal(r.facts.askPrice, 9_750_000);
    assert.ok(r.text.includes("worth a look"));
    assert.deepEqual(r.ignored.map((x) => x.sender).sort(), ["cushwake.com", "example.com"]);
  });
  it("reads a forward of a forward, and an Outlook forward with no marker", () => {
    for (const t of [`---------- Forwarded message ---------\nFrom: Pat <pat@example.com>\nDate: Tue, Jan 6, 2026\nSubject: Fwd: Industrial building\nTo: Dana <dana@example.com>\n\n---------- Forwarded message ---------\n${headers}\n\n${original}`, `See below.\n\n${headers}\n\n${original}`])
      assert.match(vp(blast("FW: Industrial building", t)).facts.property ?? "", /^250 Main Street/);
  });
  it("cuts quoted replies: On … wrote, From / Sent / To, and > lines", () => {
    for (const quoted of [`On Mon, Jan 5, 2026 at 9:12 AM John Smith\n<john.smith@cushwake.com> wrote:\n> ${original.replace(/\n/g, "\n> ")}`, `${headers}\n\n${original}`, `> ${original.replace(/\n/g, "\n> ")}`])
      assert.equal(stripEmail(`We'll pass on this one, thanks.\n\n${quoted}`, { subject: "RE: Industrial building" }).text, "We'll pass on this one, thanks.");
  });
});

describe("guards", () => {
  it("keeps one-line replies and bare names", () => {
    for (const t of ["Thanks,\nJohn", "Yes, still available.\n\nBest,\nJohn Smith", "Sounds good\n\nJohn", "Call me at 212-555-0142\n\nThanks,\nJohn Smith"]) assert.equal(stripEmail(t, { senderName: "John Smith" }).text, t);
  });
  it("handles the RFC 3676 delimiter and \\r\\n, but not a '--' divider with a deal under it", () => {
    assert.equal(stripEmail("Building for sale.\r\n-- \r\nJohn\r\n1290 Avenue of the Americas").text, "Building for sale.");
    assert.match(stripEmail("Listing 1: asking $2,000,000\n--\nListing 2: asking $3,000,000").text, /Listing 2/);
  });
  it("removes mobile footers", () => assert.equal(stripEmail("Is it still available?\n\nSent from my iPhone").text, "Is it still available?"));
  it("keeps deal lines written under the signature", () => {
    assert.match(stripEmail(`New offering below.\n\nRegards,\n${SIG}\n\n77 Water Street, New York, NY 10005\nAsking $8,000,000`).text, /77 Water Street[\s\S]*Asking/);
  });
  it("keeps the property in a short flyer that opens with the firm's name", () => {
    const r = vp(blast("Exclusive", `Exclusive opportunity in Lower Manhattan\nCushman & Wakefield is pleased to present\n77 Water Street, New York, NY 10005\n\n${SIG}`));
    assert.match(r.facts.property ?? "", /^77 Water Street/);
    assert.equal(r.ignored.length, 1);
  });
  it("never changes the original text", () => {
    const e = blast("x", `Body.\r\n\r\nBest regards,\r\n${SIG}`);
    const before = e.text;
    cleanEmail(e);
    assert.equal(e.text, before);
  });
  it("converts HTML first, joining lines wrapped in the source", () => {
    const html = "<html><head><title>x</title></head><body><!--[if mso]>junk<![endif]--><p>245 West\r\n29th Street, New York, NY 10001</p><table><tr><td>Asking Price</td><td>$12,500,000</td></tr></table></body></html>";
    assert.match(htmlToText(html), /245 West 29th Street/);
    assert.match(bestBodyText("", html), /Asking Price \$12,500,000/);
    assert.doesNotMatch(stripEmail(html).text, /junk|</);
  });
});

describe("repeated office addresses", () => {
  // no signature layout to go by: the office is part of a sentence
  const inline = (what: string) => `Contact John Smith at our office, ${HQ}, for tours. ${what}`;
  const seen = (): AddressHistory => {
    const h: AddressHistory = {};
    for (const n of ["one", "two"]) cleanEmail(blast(`Listing ${n}`, `Building for sale, asking $5,000,000.\n\nBest regards,\n${SIG}`), h);
    return h;
  };
  it("drops an address known from the sender's earlier footers", () => {
    const r = vp(blast("Listing three", inline("The property is 31 Union Square West, New York, NY 10003.")), seen());
    assert.match(r.facts.property ?? "", /^31 Union Square/);
    assert.deepEqual(r.ignored.map((x) => x.why), ["repeated"]);
    assert.match(ignoredNote(r.ignored), /1 signature address ignored: 1290 Avenue of the Americas.*cushwake\.com, repeated/);
  });
  it("needs two different emails, from the same domain", () => {
    const once: AddressHistory = {};
    for (let i = 0; i < 3; i++) cleanEmail(blast("Same blast", `Building for sale.\n\nBest regards,\n${SIG}`), once);
    assert.equal(vp(blast("Another", inline("")), once).ignored.length, 0);
    assert.equal(vp(blast("Another", inline(""), { senderEmail: "x@otherbroker.com" }), seen()).ignored.length, 0);
  });
  it("never drops an address named in the subject, even when it is the broker's own building", () => {
    const r = vp(blast("For sale: 1290 Avenue of the Americas", inline("Asking $900,000,000.")), seen());
    assert.match(r.facts.property ?? "", /^1290 Avenue/);
    assert.equal(r.ignored.length, 0);
  });
  it("doesn't learn a property that is re-marketed several times", () => {
    const h: AddressHistory = {};
    const t = "John Smith presents 500 Jericho Turnpike, Mineola, NY 11501. Asking $6,000,000.";
    for (const s of ["New listing", "Price improvement", "Last call"]) assert.match(vp(blast(s, t), h).facts.property ?? "", /^500 Jericho/);
  });
});

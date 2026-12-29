import { mondayOf, shiftDate } from "../public/lib/dates.js";

const EVENTS = [
  ["09:00-10:30 Algorithms\n  room 204", "11:00-12:00 Team standup"],
  ["10:00-11:30 Databases"],
  ["09:00-10:30 Algorithms", "15:00-16:00 Dentist"],
  ["10:00-11:30 Databases", "13:00-14:00 Lunch with Dana"],
  ["11:00-12:00 Team standup"],
];

/** A made-up week around `today`, as date → Markdown. Used by `npm run demo` and the demo page. */
export function demoWeek(today) {
  const monday = mondayOf(today);
  const documents = Object.fromEntries(
    EVENTS.map((events, offset) => [
      shiftDate(monday, offset),
      events.map((event) => `- ${event}`).join("\n"),
    ]),
  );
  const yesterday = shiftDate(today, -1);
  documents[yesterday] = join(
    documents[yesterday],
    "- [x] Pay the phone bill",
    "- [ ] 16:00-16:45 Review the pull request",
  );
  documents[today] = join(
    documents[today],
    "- [ ] !! Essay on indexes ~90m",
    "  - [x] outline",
    "  - [ ] draft",
    "- [ ] ! Reply to the landlord ~15m",
    "- [ ] ! Prepare slides for Thursday ~60m",
    "- [ ] Buy groceries ~40m",
    "- [ ] Call grandma",
    "",
    "Everything on this page is one Markdown document. Press Markdown to see it.",
  );
  documents.inbox = "- [ ] Find a new backpack\n- [ ] Read about B-trees ~60m";
  return documents;
}

function join(...lines) {
  return lines.filter((line) => line !== undefined).join("\n");
}

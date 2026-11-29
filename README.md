# KNMS Materials Stock Tracker

A role-based inventory system that tracks the condition of 150+ Montessori materials across 20 classrooms, with cycle-based reporting.

**Live:** https://knms-stock.vercel.app/ · **Case study:** https://darshni-portfolio.pages.dev/ · Part of a connected set of four school tools

## The problem
Kamala Niketan Montessori School (Trichy) runs two departments, Pre-Primary (10 classes) and Primary (10 classes). Material condition was tracked on paper lists and verbal updates. There was no central record, no repair or purchase flags and no end-of-cycle report.

## What it does
- Tracks every material per classroom: allocated count, broken, missing, paint/varnish, purchase needed and repair needed
- Admin view: a scrollable table with sticky columns (rows are items, columns are classes) and colour-coded cells
- Teacher view: a card list with a progress bar
- One shared logging modal for admins and teachers
- Pre-Primary and Primary switch independently
- Reports with issue aggregation and monthly CSV export (issues only or full log)
- Safe cycle reset behind a confirmation gate

## Key decisions
- **Built around how the school works**, not a generic inventory template.
- **Department split as a `dept` prop** threaded through components, with one new field on category documents.
- **Reset in batches of 400** to stay under Firestore's 500-write limit.
- **Second Firebase app instance** for creating teacher accounts, so the admin is never signed out.

## Tech
React, Vite, Firebase (Firestore, Auth), Vercel

## Run locally
```bash
git clone https://github.com/Darshni06/knms-stock
cd knms-stock
npm install
cp .env.example .env   # add your own Firebase config
npm run dev
```

## Status and limitations
In daily use at the school. Teachers log a category in roughly 10-15 minutes, down from hours of paperwork (approximate, not a measured benchmark).

## Related tools
[Progress Tracker](https://github.com/Darshni06/kamala-niketan) · [Class Observation Portal](https://github.com/Darshni06/Class-observation) · [School Hub](https://github.com/Darshni06/kn-landing-page)

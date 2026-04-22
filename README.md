# Star Wars Galaxy Map

An interactive, searchable map of the Star Wars galaxy. Browse thousands of canon star systems organized by their in-universe grid coordinates, explore what systems share a region of space, and search the full catalog by name.

**Live at: [https://navicomputer.net](https://navicomputer.net)**

> _This repository contains both the frontend and the backend for the project. For the IS 542 React semester project grading, see the frontend README at [`galaxy-map/README.md`](./galaxy-map/README.md)._

---

## Overview

The Star Wars galaxy is organized on a standard map grid, with columns labeled C through V and rows numbered 1 through 21. Every star system — from Coruscant to Tatooine to systems you've never heard of — occupies one of these grid squares, sometimes alongside dozens of neighbors.

This app makes that grid interactive. Click any square on the map to see which systems occupy it, type into the search panel to find a system by name and see where it sits on the map, then click through to read its details and discover what else is nearby.

---

## Features

- **Interactive galaxy grid** — a 20×21 map (columns C–V, rows 1–21) rendered as a clickable grid of squares
- **Search panel** — as you type, matching systems list in the left panel and their grid squares light up on the map
- **System list panel** — selecting a grid square reveals all canon systems located there
- **System detail page** — each system shows its name, sector, galactic region, and grid coordinate, plus a list of every system in the surrounding 3×3 neighborhood
- **Add a system** — a form lets users define a custom star system and place it anywhere on the grid
- **6,757 canon systems** seeded from the official _Star Wars: The Complete Visual Dictionary_ star systems index

---

## Tech Stack

### Frontend

- React 19 with functional components and hooks
- TypeScript (strict mode)
- React Router 7 for client-side navigation
- Vite 8 as the build tool
- `useReducer` + Context for global state management
- Hand-written CSS (no component library)

### Backend

- Node.js 20 on AWS Lambda (single handler, `backend/lambda/index.mjs`)
- AWS SDK v3 for DynamoDB access
- Routing on `event.routeKey` from the API Gateway HTTP API payload

### Cloud Infrastructure (AWS, `us-east-1`)

- **Amazon S3** — hosts the static React bundle (website endpoint, which gives SPA fallback for deep-linked routes)
- **Amazon CloudFront** — edge-cached TLS frontend; serves `https://navicomputer.net` and `https://www.navicomputer.net`
- **AWS Certificate Manager (ACM)** — issues the TLS certificate for the custom domain (in `us-east-1` for CloudFront)
- **Amazon Route 53** — authoritative DNS for `navicomputer.net`; apex + `www` aliased to the CloudFront distribution
- **Amazon API Gateway** (HTTP API) — routes `/api/*` requests to the Lambda function with CORS enabled
- **AWS Lambda** — single Node.js 20 function (`GalaxyMapAPI`) handling all seven API routes
- **Amazon DynamoDB** — `GalaxyMapSystems` table (on-demand billing) with a `GridCoordIndex` GSI for efficient per-grid-square queries
- **AWS IAM** — least-privilege execution role (`GalaxyMapLambdaRole`) scoped to the table and its GSI

Domain purchased via GoDaddy; nameservers delegated to Route 53.

---

## Project Structure

```
galaxyMap/
├── galaxy-map/                   # React / TypeScript frontend (IS 542 submission)
│   ├── src/
│   │   ├── components/           # Grid, GridCell, SearchPanel, SystemListPanel, …
│   │   ├── pages/                # Route-level pages (SystemDetailPage)
│   │   ├── context/              # AppContext (useReducer + Context)
│   │   ├── api.tsx               # fetch() wrappers for the HTTP API
│   │   └── types.tsx
│   └── package.json
│
├── backend/
│   ├── lambda/
│   │   ├── index.mjs             # Lambda handler (all routes)
│   │   └── package.json
│   └── scripts/
│       └── seedDynamo.mjs        # One-shot seed script for the DynamoDB table
│
├── AWS-PROJECT-DEPLOYMENT.md     # First-time serverless deployment walkthrough
├── SERVERLESS-UPDATE-DEPLOYMENT.md  # How to redeploy after code changes
├── CUSTOM-DOMAIN-SETUP.md        # CloudFront + Route 53 + ACM walkthrough
└── README.md                     # This file
```

---

## Running Locally

### Prerequisites

- Node.js 20+
- npm
- AWS CLI configured (only needed if you want to deploy or reseed DynamoDB)

### 1. Clone the repository

```bash
git clone https://github.com/szachbagley/star-wars-galaxy-map.git
cd star-wars-galaxy-map/galaxy-map
```

### 2. Configure the API base

Create `galaxy-map/.env`:

```
VITE_API_BASE=https://awbivenbgc.execute-api.us-east-1.amazonaws.com/api
```

(Or point at your own API Gateway if you've deployed your own stack.)

### 3. Run the frontend

```bash
npm install
npm run dev
```

The app will be running at `http://localhost:5173`. The deployed Lambda serves the API, so no local backend is needed.

---

## API Reference

All endpoints are prefixed with `/api` and served by the Lambda behind API Gateway.

| Method   | Endpoint                  | Description                                                                                |
| -------- | ------------------------- | ------------------------------------------------------------------------------------------ |
| `GET`    | `/systems`                | Return all systems.                                                                        |
| `GET`    | `/systems/grid/:col/:row` | Return all systems in a specific grid square (GSI query on `GridCoordIndex`).              |
| `GET`    | `/systems/:id`            | Return a single system by ID.                                                              |
| `GET`    | `/systems/:id/nearby`     | Return all systems in the 3×3 grid neighborhood surrounding the given system.              |
| `POST`   | `/systems`                | Create a new user-defined system.                                                          |
| `PUT`    | `/systems/:id`            | Update an existing user-defined system.                                                    |
| `DELETE` | `/systems/:id`            | Delete a user-defined system.                                                              |

Canon systems (`is_user_added = 0`) cannot be edited or deleted.

---

## Deployment

- **First-time serverless build-out:** see [`AWS-PROJECT-DEPLOYMENT.md`](./AWS-PROJECT-DEPLOYMENT.md).
- **Redeploy after code changes:** see [`SERVERLESS-UPDATE-DEPLOYMENT.md`](./SERVERLESS-UPDATE-DEPLOYMENT.md) — covers the decision tree for frontend, Lambda, API Gateway routes, IAM, and DynamoDB changes.
- **Custom domain on CloudFront:** see [`CUSTOM-DOMAIN-SETUP.md`](./CUSTOM-DOMAIN-SETUP.md).

A prior EC2-based deployment (Express + MySQL on a single t2.micro behind Caddy) is documented in `galaxy-map/TEST-DEPLOYMENT.md` for historical reference; the current production stack is serverless.

---

## Data Source

Canon star system data is sourced from the official star systems index published in the _Star Wars_ reference materials. The dataset includes each system's name, sector (where listed), galactic region, and grid coordinate. 6,757 systems are included in the seed data.

The raw data was extracted from a PDF reference document using `pdftotext` and a custom Node.js parsing script. The parser handles the PDF's two-column page layout, blank sector fields, and header/footer rows, producing a clean JSON array that was loaded into DynamoDB via `backend/scripts/seedDynamo.mjs`.

---

## Data Model

### DynamoDB table: `GalaxyMapSystems`

| Attribute       | Type   | Notes                                                           |
| --------------- | ------ | --------------------------------------------------------------- |
| `id`            | String | Partition key                                                   |
| `name`          | String | System name (also sort key on the GSI)                          |
| `sector`        | String | Galactic sector; omitted when unknown                           |
| `region`        | String | Galactic region (e.g. "Outer Rim Territories")                  |
| `grid_col`      | String | Column letter, C through V                                      |
| `grid_row`      | Number | Row number, 1 through 21                                        |
| `gridCoord`     | String | Synthetic `"${col}-${row}"` composite key — GSI partition key   |
| `description`   | String | Optional lore text; omitted for seeded canon data               |
| `is_user_added` | Number | `1` for user-created entries, `0` for canon                     |
| `created_at`    | String | ISO-8601 timestamp                                              |
| `updated_at`    | String | ISO-8601 timestamp                                              |

**GSI `GridCoordIndex`:** partition key `gridCoord`, sort key `name`, projection ALL. Used by `GET /systems/grid/:col/:row` and the nearby-systems query.

The API response strips `gridCoord` and returns `id` as a number and `is_user_added` as `0`/`1` to keep the wire shape stable across the Lambda rewrite.

---

## State Management

The frontend manages a small set of global state in a `useReducer` + Context store:

- **`systems`** — the full list of all systems, fetched from the API on load and used as the source of truth for all grid, panel, and detail views
- **`selectedCoordinate`** — the grid square the user has clicked, driving the right-hand system list panel
- **`selectedSystem`** — the system the user has navigated to, driving the detail page
- **`uiState`** — transient UI concerns: loading status, error messages, and form visibility

Search query and its derived match set live as local state in the `SearchPanel` component; the highlighted-cell set is lifted to `App` so the `Grid` can consume it. Per-square system lists and 3×3 neighbor views are derived from `systems` at render time rather than stored as separate state.

---

## Course Context

This project was built as the IS 542 (Enterprise Application Development) semester project at Brigham Young University. The assignment requires a fully functional single-page application built with TypeScript and React that interacts with at least one web API, demonstrates effective state management, implements client-side routing, and provides a polished user experience on both desktop and mobile.

A follow-on assignment required migrating the backend to a fully serverless AWS architecture (S3 + CloudFront + API Gateway + Lambda + DynamoDB), which is the stack the app runs on today.

---

## License

This project is for educational purposes. Star Wars canon data belongs to Lucasfilm Ltd. / Disney. The underlying system list is sourced from officially published reference materials.

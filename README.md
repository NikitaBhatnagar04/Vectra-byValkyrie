# VECTRA
### Vehicle Evaluation, Coordination, Tracking & Recovery Analytics

**Don't just track ageing inventory. Engineer its recovery.**

VECTRA is an intelligent automotive inventory recovery platform that helps multi-location dealerships identify ageing vehicles, understand why they are not selling, discover cross-store opportunities, and make financially informed recovery decisions.

Instead of simply tracking inventory, VECTRA connects analytics with actionable decisions, bringing prediction, diagnosis, financial evaluation, and dealership coordination into one unified platform.

**DETECT. DIAGNOSE. DECIDE. RECOVER.**

---

## The Problem

Ageing inventory is more than a sales problem. It is a financial and operational challenge.

Dealerships face:
- Capital getting locked in unsold vehicles.
- Increasing holding and financing costs.
- Pricing and demand mismatches that go unnoticed.
- Missed opportunities across dealership locations.
- Unclear decisions between repairing, repricing, transferring, or wholesaling vehicles.

Traditional inventory systems show what is ageing. VECTRA focuses on what should happen next.

📊 Project Presentation

Our complete project presentation covering the problem statement, proposed solution, key features, architecture and implementation.

"View Project Presentation (PPT)" (https://drive.google.com/file/d/1JZ9NWsjSwm-lxb4QYvNCMqBDQWpdRZFp/view?usp=drivesdk)

🎥 Product Demonstrations

Explore both sides of the Vectra platform through our video walkthroughs.

Dashboard| Demonstration
Employee Dashboard| "Watch Employee Dashboard Demo" (https://youtu.be/xHgAP2AE1JY)
Manager Dashboard| "Watch Manager Dashboard Demo" (https://youtu.be/u51-cElLhT4)

---

Built with curiosity, collaboration and a shared vision by Team Valkyrie.


## Our Solution

VECTRA transforms inventory monitoring into an intelligent recovery workflow.

### Key Features

**1. Intelligent Inventory Monitoring**

Centralized visibility into vehicle inventory, ageing trends, holding costs, and risk indicators across dealerships.

**2. Predictive Ageing Analytics**

Identify vehicles at risk of remaining unsold for longer using time-to-sell analysis and inventory trends.

**3. Explainable Diagnosis**

Understand potential reasons behind slow-moving inventory, including pricing mismatches, weak demand, listing quality, and vehicle condition.

**4. Cross-Dealership Intelligence**

Discover suitable destination dealerships for vehicles and separately identify stores that can provide required parts or resources.

**5. Financial Recovery Optimization**

Compare six possible strategies:

- Hold
- Reprice
- Inspect and Repair
- Transfer
- Repair + Transfer
- Wholesale

Each strategy is evaluated against a do-nothing baseline to identify its incremental financial benefit.

**6. Approval-Based Execution**

Recovery plans move through manager review, approval, task assignment, and execution, maintaining accountability throughout the process.

**7. Dynamic Reassessment**

When conditions change, VECTRA reassesses the existing recovery plan, generates an updated version, and preserves the previous decision history.

**8. EV Diagnostic Report Validation**

Process EV diagnostic reports, extract reported battery information, and validate report freshness, completeness, and consistency.

**9. Recovery Flow Visualization**

Follow each vehicle's journey through diagnosis, matching, financial planning, approvals, tasks, and recovery outcomes.

**10. Role-Based Dashboards**

Separate experiences for Operations Analysts, Managers, and Administrators, supported by individual accounts and dealership-level access controls.

---

## What Makes VECTRA Different?

Most inventory platforms focus on monitoring ageing vehicles.

VECTRA focuses on **engineering their recovery**.

- It does not stop at identifying an ageing vehicle. It investigates potential reasons.
- It does not recommend a transfer without evaluating the destination opportunity.
- It does not treat parts sourcing and vehicle destination as the same problem.
- It does not compare strategies only on selling price. It considers holding and action costs.
- It does not treat recommendations as final. Managers review and approve actions.
- It does not discard previous plans when conditions change. It preserves the decision history and reassesses.

The result is a connected decision-support system that links inventory intelligence with real operational workflows.

---

## How VECTRA Works

```text
       INVENTORY MONITORING
                |
                v
         AGEING RISK DETECTION
                |
                v
         VEHICLE DIAGNOSIS
                |
                v
       CROSS-STORE DISCOVERY
                |
                v
      FINANCIAL SCENARIO ANALYSIS
                |
                v
        MANAGER APPROVAL
                |
                v
        TASK EXECUTION
                |
                v
       DYNAMIC REASSESSMENT
                |
                v
        RECOVERY OUTCOME
```

Every vehicle is tracked through a persistent Recovery Case, connecting its evidence, diagnosis, proposed strategies, approvals, events, and outcomes.

---

## Technology Stack

VECTRA is primarily built using **TypeScript**, which accounts for 99.7% of the repository's detected language composition on GitHub.

| Technology | How We Used It |
|---|---|
| TypeScript | Core application development, business logic, typed data models, and frontend-backend integration |
| React | Building interactive dashboards and reusable user interface components |
| Tailwind CSS | Creating a consistent, responsive interface |
| Recharts | Visualizing inventory trends, financial comparisons, and analytics |
| Node.js | Running backend application logic and services |
| Express | Handling API routes and application requests, where configured |
| Prisma ORM | Managing database models and application data access |
| PostgreSQL | Relational database support for persistent application data |
| SQLite | Lightweight local database support, where configured |
| Vite | Frontend development server and production build tooling |

*GitHub's language percentages describe the repository's code composition, not the percentage of features implemented. The technologies above reflect the application architecture; individual integrations should be verified against the source and dependencies.*

---

## Project Architecture

VECTRA follows a modular architecture that separates the user interface, backend services, business logic, and data management.

```text
VECTRA
 |
 |-- Frontend
 |    |-- React Components
 |    |-- Dashboards
 |    |-- Inventory Views
 |    |-- Recovery Visualization
 |
 |-- Backend
 |    |-- Authentication
 |    |-- API Routes
 |    |-- Business Services
 |    |-- Approval Workflow
 |
 |-- Application Engine
 |    |-- Recovery Calculations
 |    |-- Diagnosis Logic
 |    |-- Matching Logic
 |    |-- Analytics
 |
 |-- Database
      |-- Users
      |-- Dealerships
      |-- Vehicles
      |-- Recovery Cases
      |-- Plans and Approvals
      |-- Tasks and Events
```

## Financial Recovery Logic

VECTRA evaluates recovery strategies using a common financial baseline.

**Net Recovery**

```text
Net Recovery = Sale Proceeds - Holding Costs - Action Costs
```

**Recovery Benefit**

```text
Recovery Benefit = Strategy Net Recovery - Do-Nothing Net Recovery
```

This helps distinguish between strategies that simply generate a sale and those that improve the overall recovery outcome.

---

## Security and Access Control

VECTRA supports individual user accounts with role-based and dealership-level access restrictions.

- Operations Analysts manage assigned inventory and recovery cases.
- Managers review plans, approve decisions, and monitor operations.
- Administrators manage users, permissions, and configurations.

Backend authorization, approval separation, and audit history help maintain accountability and protect access to dealership data.

---

## Repository Structure

```text
VECTRA/
│
├── prisma/                 # Database schema and ORM configuration
├── public/
│   └── assets/             # Public application assets
│
├── server/                 # Backend routes and services
│
├── src/
│   ├── assets/images/      # Application images
│   ├── components/         # Reusable UI components
│   ├── engine/             # Core recovery and business logic
│   ├── services/           # Application service integrations
│   ├── types/              # TypeScript interfaces and types
│   ├── utils/              # Shared utility functions
│   ├── App.tsx
│   ├── index.css
│   └── main.tsx
│
├── .env.example
├── README.md
├── SETUP_POSTGRESQL.md
├── package.json
├── server.ts
├── tsconfig.json
└── vite.config.ts
```

---

## Getting Started

### Prerequisites

- Node.js
- Bun or npm
- PostgreSQL (if using the PostgreSQL configuration)

### Installation

```bash
git clone https://github.com/NikitaBhatnagar04/Vectra-byValkyrie.git

cd Vectra-byValkyrie

npm install
```

### Environment Setup

Create a `.env` file using the provided example:

```bash
cp .env.example .env
```

Configure the required database and application environment variables.

### Database Setup

Refer to `SETUP_POSTGRESQL.md` for PostgreSQL configuration.

For Prisma-based database setup, use the commands configured for the project:

```bash
npx prisma generate
npx prisma migrate dev
```

### Run the Application

```bash
npm run dev
```

Use the local URL displayed in your terminal to access VECTRA.

---

## Our Vision

We believe inventory management should go beyond tracking what is sitting in a dealership.

It should help teams understand why it is sitting there, identify where opportunities exist, and determine the most financially sensible next action.

VECTRA is built around that idea: turning ageing inventory into actionable recovery opportunities.

---

## Team Valkyrie

**Project:** VECTRA  
**Category:** Data Analytics

| Team Member | Role |
|---|---|
| **Vanshika Garg** | Team Leader |
| **Nikita Bhatnagar** | Team Member |

**Built with ambition by Team Valkyrie.**

---

## Rights and Ownership

© 2026 **Team VECTRA | Vanshika Garg & Nikita Bhatnagar.**

All rights reserved.

The concept, project implementation, design, documentation, and associated original work are the intellectual property of Team VECTRA, subject to applicable third-party licenses and component terms.

Unauthorized reproduction, redistribution, or commercial use of the team's original work without prior permission is not permitted.

---

**VECTRA: From ageing inventory to intelligent recovery.**

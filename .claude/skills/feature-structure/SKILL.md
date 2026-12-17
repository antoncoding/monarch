---
name: feature-structure
description: Architecture patterns for organizing feature modules in the codebase. Use when creating new files, brand new features or pages.
---


### Tech Stack

React 18 · Next.js 15 · TypeScript · Wagmi · TanStack Query · Biome

### Feature Structure

```
src/features/{feature-name}/
├── {feature-name}-view.tsx    # Main orchestrator
├── components/                 # Feature-specific components
│   ├── filters/
│   ├── table/
│   └── {component}.tsx
├── hooks/                     # Feature-specific hooks (optional)
└── utils/                     # Feature-specific utilities (optional)
```


## Architecture

### Project Structure
```
/app                    # Next.js App Router pages
  /markets             # Market listing
  /market/[chainId]/[marketId]  # Market detail
  /positions/[account] # User positions
  /autovault           # Vault listing + detail
  /rewards             # Rewards dashboard
  /portfolios          # Saved portfolios
  /admin/stats         # Admin stats
/src
  /data-sources        # Data fetching layer
    /monarch-api/      # Monarch indexer reads
    /morpho-api/       # Morpho GraphQL and REST reads
  /hooks               # Custom hooks
    /queries/          # React Query hooks
  /stores              # Zustand stores
  /features            # Feature modules (markets, positions, autovault, swap, rewards)
  /constants           # Static data (oracle cache, chain configs)
  /utils               # Utilities (types, networks, RPC, etc.)
```

### File Naming

- Stores: `src/stores/use{Feature}{State}.ts`
- Queries: `src/hooks/queries/use{Entity}Query.ts`
- Derived hooks: `src/hooks/use{Processed|Filtered}{Entity}.ts`
- Features: `src/features/{name}/{name}-view.tsx`

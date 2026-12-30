// Queries for Morpho Vault API
// Reference: https://blue-api.morpho.org/graphql

// Query for fetching listed Morpho vaults across supported chains
export const allVaultsQuery = `
  query AllVaults($first: Int, $skip: Int, $where: VaultFilters) {
    vaults(first: $first, skip: $skip, where: $where) {
      items {
        address
        chain {
          id
        }
        name
        metadata {
          description
        }
        state {
          totalAssets
          curators { image }
          allocation { market { marketId } }
        }
        asset {
          address
          symbol
        }
      }
      pageInfo {
        countTotal
      }
    }
  }
`;

export const vaultV2MetadataQuery = `
  query VaultV2Metadata($first: Int, $skip: Int, $where: VaultV2sFilters) {
    vaultV2s(first: $first, skip: $skip, where: $where) {
      items {
        address
        chain {
          id
        }
        name
        symbol
        listed
        curator {
          address
        }
        curators(first: 10) {
          items {
            name
            image
            addresses {
              address
            }
          }
        }
        metadata {
          description
          image
        }
        asset {
          address
          symbol
        }
      }
    }
  }
`;

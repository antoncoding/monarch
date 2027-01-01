import { ChevronDownIcon } from '@radix-ui/react-icons';
import { AddressIdentity } from '@/components/shared/address-identity';
import type { VaultV2Data } from '@/hooks/useVaultV2Data';
import type { SupportedNetworks } from '@/utils/networks';

export function VaultRoles({ data, chainId }: { data?: VaultV2Data | null; chainId: SupportedNetworks }) {
  if (!data) return null;
  const roles = [
    { label: 'Owner', accounts: data.owner ? [data.owner] : [] },
    { label: 'Curator', accounts: data.curator ? [data.curator] : [] },
    { label: 'Allocators', accounts: data.allocators },
    { label: 'Sentinels', accounts: data.sentinels },
  ];
  return (
    <details className="group/roles border-t border-border">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-4 text-sm font-medium [&::-webkit-details-marker]:hidden">
        Roles & permissions
        <ChevronDownIcon className="size-4 text-secondary group-open/roles:rotate-180" />
      </summary>
      <dl className="space-y-3 pb-5">
        {roles.map(({ label, accounts }) => (
          <div
            key={label}
            className="grid grid-cols-[5rem_minmax(0,1fr)] items-baseline gap-3 text-sm"
          >
            <dt className="text-secondary">{label}</dt>
            <dd className="flex flex-wrap gap-2">
              {accounts.length
                ? accounts.map((address) => (
                    <AddressIdentity
                      key={address}
                      address={address}
                      chainId={chainId}
                    />
                  ))
                : '–'}
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

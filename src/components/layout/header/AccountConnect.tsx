import { useConnection } from 'wagmi';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useConnectRedirect } from '@/components/providers/ConnectRedirectProvider';
import { useWalletModal } from '@/components/providers/WalletModalProvider';
import { AccountDropdown } from './AccountDropdown';

function AccountConnect({ onConnectPath, compact = false }: { onConnectPath?: string; compact?: boolean }) {
  const { isConnected } = useConnection();
  const { setRedirectPath } = useConnectRedirect();
  const { openWalletModal } = useWalletModal();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const handleConnect = () => {
    setRedirectPath(onConnectPath);
    openWalletModal();
  };

  return (
    <div
      className="flex shrink-0"
      {...(!mounted && {
        'aria-hidden': true,
        style: {
          opacity: 0,
          pointerEvents: 'none',
          userSelect: 'none',
        },
      })}
    >
      {isConnected ? (
        <div className="flex transition-opacity hover:opacity-80">
          <AccountDropdown />
        </div>
      ) : (
        <Button
          onClick={handleConnect}
          type="button"
          variant="primary"
          className={compact ? 'h-8 px-3.5 py-1.5' : undefined}
        >
          Connect
        </Button>
      )}
    </div>
  );
}

export default AccountConnect;

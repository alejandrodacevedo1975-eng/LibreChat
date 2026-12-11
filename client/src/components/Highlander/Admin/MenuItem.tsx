import * as Menu from '@ariakit/react/menu';
import { ShieldCheck } from 'lucide-react';
import { useAuthContext } from '~/hooks/AuthContext';

/** Entrada del menú de cuenta; solo visible para el rol ADMIN (el servidor vuelve a verificarlo). */
export default function AdminMenuItem({ onOpen }: { onOpen: () => void }) {
  const { user, isAuthenticated } = useAuthContext();
  if (!isAuthenticated || user?.role !== 'ADMIN') return null;
  return (
    <Menu.MenuItem onClick={onOpen} className="select-item text-sm">
      <ShieldCheck className="icon-md" aria-hidden="true" />
      Administración HIGHLANDER
    </Menu.MenuItem>
  );
}

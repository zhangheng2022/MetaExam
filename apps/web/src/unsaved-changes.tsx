import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  type RefObject,
} from 'react';
import { useBlocker } from 'react-router';
import { Modal } from '@metaexam/ui';

type ConfirmLogout = (logout: () => void) => void;
export const LogoutGuardContext = createContext<RefObject<ConfirmLogout | null> | null>(null);
export function UnsavedChangesGuard({ dirty, busy }: { dirty: boolean; busy: boolean }) {
  const blocker = useBlocker(dirty || busy);
  const guardRef = useContext(LogoutGuardContext);
  const [logout, setLogout] = useState<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (!guardRef || (!dirty && !busy)) return;
    const confirm: ConfirmLogout = (action) => setLogout(() => action);
    guardRef.current = confirm;
    return () => {
      if (guardRef.current === confirm) guardRef.current = null;
    };
  }, [guardRef, dirty, busy]);
  useEffect(() => {
    if (!dirty && !busy) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, busy]);
  return (
    <Modal
      open={!!logout || blocker.state === 'blocked'}
      title={busy ? '正在保存，请稍候' : dirty ? '放弃尚未保存的修改？' : '确认退出登录？'}
      okText={dirty || busy ? '放弃修改' : '退出登录'}
      cancelText="继续编辑"
      okButtonProps={{ disabled: busy }}
      onOk={() => {
        if (busy) return;
        if (logout) {
          setLogout(null);
          logout();
        } else if (blocker.state === 'blocked') blocker.proceed();
      }}
      onCancel={() => {
        setLogout(null);
        if (blocker.state === 'blocked') blocker.reset();
      }}
    >
      {busy
        ? '请等待操作完成后再离开。'
        : dirty
          ? '离开后，尚未保存的修改将丢失。'
          : '修改已保存，可以退出登录。'}
    </Modal>
  );
}

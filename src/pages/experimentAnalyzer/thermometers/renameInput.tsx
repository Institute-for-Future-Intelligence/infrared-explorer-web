import { useEffect, useRef } from 'react';
import type { InputProps, InputRef } from 'antd';
import { Input } from 'antd';

/**
 * The name box of the player's rename prompts (playerContextMenu.tsx). `autoFocus` does not work in a
 * Modal.confirm: its content is committed into a portal that is not in the page yet, so the focus call is
 * lost, and the dialog then focuses itself. The box takes the focus a tick after it is mounted instead
 * (antd's own OK button does the same), with the current name selected so that typing replaces it.
 */
const RenameInput = (props: Omit<InputProps, 'ref'>) => {
  const ref = useRef<InputRef>(null);
  useEffect(() => {
    const timer = setTimeout(() => ref.current?.focus({ cursor: 'all', preventScroll: true }));
    return () => clearTimeout(timer);
  }, []);
  return <Input ref={ref} {...props} />;
};

export default RenameInput;

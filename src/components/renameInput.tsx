import { useEffect, useRef } from 'react';
import type { InputProps, InputRef } from 'antd';
import { Input } from 'antd';

/**
 * The name box of every dialog that names or renames something: the player's rename prompts
 * (playerContextMenu.tsx), the cards' Rename, Save as…, a class's or an experiment's name, the profile's
 * display name, an annotation's note. `autoFocus` does not work in an antd Modal: its content is
 * committed into a portal that is not in the page yet, so the focus call is lost, and the dialog then
 * focuses itself. The box takes the focus a tick after it is mounted instead (antd's own OK button does
 * the same), with what is in it selected so that typing replaces it. Mount it with the dialog
 * (`destroyOnHidden`) so each opening focuses it again.
 */
const RenameInput = (props: Omit<InputProps, 'ref' | 'autoFocus'>) => {
  const ref = useRef<InputRef>(null);
  useEffect(() => {
    const timer = setTimeout(() => ref.current?.focus({ cursor: 'all', preventScroll: true }));
    return () => clearTimeout(timer);
  }, []);
  return <Input ref={ref} {...props} />;
};

export default RenameInput;

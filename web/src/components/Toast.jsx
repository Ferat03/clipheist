import { useCallback, useEffect, useRef, useState } from 'react';

export const useToast = () => {
  const [message, setMessage] = useState(null);
  const timer = useRef(null);

  const show = useCallback((text) => {
    clearTimeout(timer.current);
    setMessage(text);
    timer.current = setTimeout(() => setMessage(null), 2400);
  }, []);

  useEffect(() => () => clearTimeout(timer.current), []);

  const node = message ? (
    <div className="toast" role="status">
      {message}
    </div>
  ) : null;

  return [node, show];
};

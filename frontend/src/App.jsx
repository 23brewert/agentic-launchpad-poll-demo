import { useEffect, useState } from 'react';
import CreatePoll from './CreatePoll.jsx';
import Poll from './Poll.jsx';

function usePath() {
  const [path, setPath] = useState(window.location.pathname);
  useEffect(() => {
    const onPop = () => setPath(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const navigate = (to) => {
    window.history.pushState(null, '', to);
    setPath(to);
  };
  return [path, navigate];
}

export default function App() {
  const [path, navigate] = usePath();
  const [status, setStatus] = useState(null);
  const pollId = /^\/p\/([A-Za-z0-9_-]+)$/.exec(path)?.[1];

  useEffect(() => { if (!pollId) setStatus(null); }, [pollId]);

  const home = (e) => { e.preventDefault(); navigate('/'); };

  return (
    <main>
      <header>
        <a href="/" onClick={home}>Live Polls</a>
        {status && (
          <span className="status">
            <span className={`dot${status.live ? ' live' : ''}`} />
            {status.text}
          </span>
        )}
      </header>
      {pollId
        ? <Poll key={pollId} id={pollId} onStatus={setStatus} onHome={() => navigate('/')} />
        : <CreatePoll onCreated={(id) => navigate(`/p/${id}`)} />}
    </main>
  );
}

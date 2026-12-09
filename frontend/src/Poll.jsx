import { useEffect, useState } from 'react';
import { getPoll, vote, streamUrl } from './api.js';

const voteKey = (id) => `vote:${id}`;

export default function Poll({ id, onStatus, onHome }) {
  const [poll, setPoll] = useState(null);
  const [counts, setCounts] = useState([]);
  const [missing, setMissing] = useState(false);
  const [myVote, setMyVote] = useState(() => localStorage.getItem(voteKey(id)));
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  // Load the poll, then subscribe to live results.
  useEffect(() => {
    let es;
    let cancelled = false;
    getPoll(id)
      .then((p) => {
        if (cancelled) return;
        setPoll(p);
        setCounts(p.counts);
        document.title = `${p.question} · Live Polls`;
        es = new EventSource(streamUrl(id));
        es.addEventListener('counts', (e) => setCounts(JSON.parse(e.data)));
        es.onopen = () => onStatus({ live: true, text: 'Live' });
        es.onerror = () => onStatus({ live: false, text: 'Reconnecting…' }); // EventSource retries itself
        onStatus({ live: false, text: 'Connecting…' });
      })
      .catch(() => !cancelled && setMissing(true));
    return () => {
      cancelled = true;
      es?.close();
      document.title = 'Live Polls';
    };
  }, [id, onStatus]);

  async function cast(i) {
    setError('');
    try {
      const { counts: c } = await vote(id, i);
      localStorage.setItem(voteKey(id), String(i));
      setMyVote(String(i));
      setCounts(c);
    } catch (err) {
      if (err.status === 409) {
        const prev = localStorage.getItem(voteKey(id)) ?? '';
        localStorage.setItem(voteKey(id), prev);
        setMyVote(prev);
        if (err.data?.counts) setCounts(err.data.counts);
      }
      setError(err.message);
    }
  }

  async function copy() {
    try { await navigator.clipboard.writeText(window.location.href); } catch { /* clipboard blocked */ }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  if (missing) {
    return (
      <section className="card">
        <h1>Poll not found</h1>
        <p className="muted">It may have expired. Polls last 7 days.</p>
        <div className="actions"><button className="primary" onClick={onHome}>Create a new poll</button></div>
      </section>
    );
  }
  if (!poll) return <section className="card"><p className="muted">Loading…</p></section>;

  const voted = myVote !== null;
  const total = counts.reduce((a, b) => a + b, 0);

  return (
    <section className="card">
      <h1>{poll.question}</h1>
      <p className="muted">{voted ? 'Thanks for voting. Results update live.' : 'Pick one. Results update live for everyone.'}</p>

      {poll.options.map((label, i) => {
        const n = counts[i] ?? 0;
        const pct = total ? Math.round((n / total) * 100) : 0;
        const mine = voted && myVote === String(i);
        return (
          <button key={i} type="button" className={`option${mine ? ' mine' : ''}`} disabled={voted} onClick={() => cast(i)}>
            <span className="fill" style={{ width: voted ? `${pct}%` : 0 }} />
            <span className="content">
              <span className="label">{label}</span>
              <span className="pct">{voted ? `${pct}% · ${n}` : ''}</span>
            </span>
          </button>
        );
      })}

      <p className="muted total">{total} vote{total === 1 ? '' : 's'}</p>
      <div className="error" role="alert">{error}</div>

      <div className="share">
        <input type="text" readOnly value={window.location.href} aria-label="Share link" onFocus={(e) => e.target.select()} />
        <button type="button" onClick={copy}>{copied ? 'Copied!' : 'Copy link'}</button>
      </div>
    </section>
  );
}

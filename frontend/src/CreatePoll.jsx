import { useState } from 'react';
import { createPoll } from './api.js';

const MAX_OPTIONS = 8;
let nextKey = 0;
const blank = () => ({ key: nextKey++, text: '' });

export default function CreatePoll({ onCreated }) {
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(() => [blank(), blank()]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const setOption = (key, text) => setOptions((o) => o.map((x) => (x.key === key ? { ...x, text } : x)));
  const removeOption = (key) => setOptions((o) => (o.length > 2 ? o.filter((x) => x.key !== key) : o));

  async function submit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const { id } = await createPoll(question.trim(), options.map((o) => o.text.trim()).filter(Boolean));
      onCreated(id);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h1>Create a poll</h1>
      <form onSubmit={submit} autoComplete="off">
        <label htmlFor="question">Question</label>
        <input id="question" type="text" maxLength={200} required value={question}
          placeholder="What should we have for lunch?" onChange={(e) => setQuestion(e.target.value)} />

        <label className="spaced">Options</label>
        {options.map((o, i) => (
          <div className="row" key={o.key}>
            <input type="text" maxLength={100} value={o.text} placeholder={`Option ${i + 1}`}
              aria-label={`Option ${i + 1}`} onChange={(e) => setOption(o.key, e.target.value)} />
            <button type="button" className="icon" aria-label={`Remove option ${i + 1}`}
              disabled={options.length <= 2} onClick={() => removeOption(o.key)}>✕</button>
          </div>
        ))}
        <button type="button" disabled={options.length >= MAX_OPTIONS}
          onClick={() => setOptions((o) => [...o, blank()])}>+ Add option</button>

        <div className="error" role="alert">{error}</div>
        <div className="actions">
          <button className="primary" type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create poll'}</button>
        </div>
      </form>
    </section>
  );
}

type Props = { onClose: () => void }
export function Login({ onClose }: Props) {
  return <div className="login-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section className="login-card" role="dialog" aria-modal="true" aria-labelledby="login-title">
      <button className="close-button" aria-label="Close sign-in preview" onClick={onClose}>×</button>
      <span className="login-flower">✳</span><p className="eyebrow">A little space for family</p><h2 id="login-title">Welcome back</h2>
      <p className="login-copy">Sign-in is a visual preview only. Authentication is not connected yet.</p>
      <label>Email address<input type="email" placeholder="you@example.com" disabled /></label>
      <label>Password<input type="password" placeholder="Your password" disabled /></label>
      <button className="primary-button login-submit" disabled>Sign in <span>→</span></button>
      <p className="login-footnote">Private, invitation-only access is planned for a later phase.</p>
    </section>
  </div>
}

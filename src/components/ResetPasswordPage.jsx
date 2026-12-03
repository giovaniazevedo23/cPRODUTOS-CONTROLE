import React, { useState } from 'react';
import logo from '../assets/logo.jpg';

function getStrength(pwd) {
  const s = String(pwd || '');
  if (!s) return { score: 0, label: '', color: '#e2e8f0' };
  let score = 0;
  if (s.length >= 6) score += 1;
  if (s.length >= 8) score += 1;
  if (/[A-Z]/.test(s) && /[a-z]/.test(s)) score += 1;
  if (/\d/.test(s) || /[^A-Za-z0-9]/.test(s)) score += 1;
  if (score <= 1) return { score: 1, label: 'Fraca', color: '#ef4444' };
  if (score === 2) return { score: 2, label: 'Razoável', color: '#f59e0b' };
  if (score === 3) return { score: 3, label: 'Boa', color: '#3b82f6' };
  return { score: 4, label: 'Forte', color: '#10b981' };
}

export default function ResetPasswordPage({
  appName = 'GESTE Loja',
  status = 'checking', // 'checking' | 'ready' | 'invalid' | 'success'
  email = '',
  errorMsg = '',
  successMsg = '',
  submitting = false,
  onSubmit,
  onGoToLogin,
}) {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [localError, setLocalError] = useState('');

  const strength = getStrength(newPassword);
  const passwordsMatch = confirmPassword.length > 0 && newPassword === confirmPassword;

  const handleFormSubmit = (e) => {
    e.preventDefault();
    setLocalError('');
    if (!newPassword || newPassword.length < 6) {
      setLocalError('A nova senha precisa ter no mínimo 6 caracteres.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setLocalError('As duas senhas digitadas não conferem.');
      return;
    }
    onSubmit?.(newPassword);
  };

  return (
    <div
      style={{
        minHeight: '100dvh',
        width: '100%',
        background: 'linear-gradient(180deg, #fffaf5 0%, #f8fafc 55%, #f1f5f9 100%)',
        display: 'flex',
        flexDirection: 'column',
        fontFamily: "'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif",
        color: '#0f172a',
        boxSizing: 'border-box',
      }}
    >
      <header
        style={{
          width: '100%',
          background: '#ffffff',
          borderBottom: '1px solid #e2e8f0',
          padding: '0.85rem 1.25rem',
          boxSizing: 'border-box',
        }}
      >
        <div
          style={{
            maxWidth: '920px',
            margin: '0 auto',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.75rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
            <img
              src={logo}
              alt={appName}
              style={{ width: '36px', height: '36px', borderRadius: '10px', objectFit: 'cover', border: '1px solid #fed7aa' }}
            />
            <div>
              <div style={{ fontWeight: 800, fontSize: '0.96rem', color: '#0f172a', lineHeight: 1.15 }}>{appName}</div>
              <div style={{ fontSize: '0.72rem', color: '#64748b' }}>Central de Segurança</div>
            </div>
          </div>
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem',
              background: '#ecfdf5',
              color: '#047857',
              border: '1px solid #a7f3d0',
              borderRadius: '999px',
              padding: '0.3rem 0.7rem',
              fontSize: '0.72rem',
              fontWeight: 700,
              flexShrink: 0,
            }}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
            Ambiente Seguro
          </span>
        </div>
      </header>

      <main
        style={{
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '2rem 1rem',
          boxSizing: 'border-box',
        }}
      >
        <div
          style={{
            width: '100%',
            maxWidth: '440px',
            background: '#ffffff',
            borderRadius: '20px',
            border: '1px solid #e2e8f0',
            borderTop: '5px solid #FF921C',
            boxShadow: '0 20px 50px rgba(15, 23, 42, 0.08)',
            padding: '2rem 1.75rem',
            boxSizing: 'border-box',
          }}
        >
          {status === 'checking' && (
            <div style={{ textAlign: 'center', padding: '1.5rem 0.5rem' }}>
              <div
                style={{
                  width: '54px',
                  height: '54px',
                  borderRadius: '16px',
                  background: '#fff7ed',
                  color: '#FF921C',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginBottom: '1rem',
                }}
              >
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                </svg>
              </div>
              <h1 style={{ margin: '0 0 0.45rem', fontSize: '1.25rem', fontWeight: 800 }}>Validando link de segurança...</h1>
              <p style={{ margin: 0, fontSize: '0.88rem', color: '#64748b', lineHeight: 1.5 }}>
                Aguarde um instante enquanto verificamos sua solicitação de nova senha.
              </p>
            </div>
          )}

          {status === 'invalid' && (
            <div style={{ textAlign: 'center', padding: '0.75rem 0.25rem' }}>
              <div
                style={{
                  width: '56px',
                  height: '56px',
                  borderRadius: '16px',
                  background: '#fef2f2',
                  color: '#dc2626',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginBottom: '1rem',
                }}
              >
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="8" x2="12" y2="12" />
                  <line x1="12" y1="16" x2="12.01" y2="16" />
                </svg>
              </div>
              <h1 style={{ margin: '0 0 0.5rem', fontSize: '1.25rem', fontWeight: 800, color: '#0f172a' }}>
                Link expirado ou já utilizado
              </h1>
              <p style={{ margin: '0 0 1.5rem', fontSize: '0.88rem', color: '#64748b', lineHeight: 1.55 }}>
                {errorMsg || 'Por segurança, cada link de redefinição vale apenas uma vez. Solicite um novo link na tela de acesso.'}
              </p>
              <button
                type="button"
                onClick={onGoToLogin}
                style={{
                  width: '100%',
                  padding: '0.85rem 1.25rem',
                  borderRadius: '12px',
                  border: 'none',
                  background: 'linear-gradient(135deg, #FF921C 0%, #EA580C 100%)',
                  color: '#ffffff',
                  fontWeight: 800,
                  fontSize: '0.94rem',
                  cursor: 'pointer',
                  boxShadow: '0 8px 20px rgba(255, 146, 28, 0.28)',
                }}
              >
                Voltar para a {appName}
              </button>
            </div>
          )}

          {status === 'success' && (
            <div style={{ textAlign: 'center', padding: '0.75rem 0.25rem' }}>
              <div
                style={{
                  width: '60px',
                  height: '60px',
                  borderRadius: '50%',
                  background: '#dcfce7',
                  color: '#16a34a',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginBottom: '1rem',
                }}
              >
                <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              </div>
              <h1 style={{ margin: '0 0 0.5rem', fontSize: '1.3rem', fontWeight: 800, color: '#0f172a' }}>
                Senha atualizada com sucesso!
              </h1>
              <p style={{ margin: '0 0 1.5rem', fontSize: '0.88rem', color: '#475569', lineHeight: 1.55 }}>
                {successMsg || 'Sua nova senha já está ativa e pronta para uso.'}
              </p>
              <button
                type="button"
                onClick={onGoToLogin}
                style={{
                  width: '100%',
                  padding: '0.88rem 1.25rem',
                  borderRadius: '12px',
                  border: 'none',
                  background: 'linear-gradient(135deg, #FF921C 0%, #EA580C 100%)',
                  color: '#ffffff',
                  fontWeight: 800,
                  fontSize: '0.94rem',
                  cursor: 'pointer',
                  boxShadow: '0 8px 20px rgba(255, 146, 28, 0.28)',
                }}
              >
                Acessar a {appName}
              </button>
            </div>
          )}

          {status === 'ready' && (
            <>
              <div style={{ textAlign: 'center', marginBottom: '1.5rem' }}>
                <div
                  style={{
                    width: '54px',
                    height: '54px',
                    borderRadius: '16px',
                    background: 'linear-gradient(135deg, #fff7ed 0%, #ffedd5 100%)',
                    border: '1px solid #fed7aa',
                    color: '#ea580c',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginBottom: '0.85rem',
                  }}
                >
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" />
                  </svg>
                </div>
                <h1 style={{ margin: '0 0 0.35rem', fontSize: '1.32rem', fontWeight: 800, color: '#0f172a' }}>
                  Redefinir sua senha
                </h1>
                <p style={{ margin: 0, fontSize: '0.84rem', color: '#64748b' }}>
                  Escolha uma nova senha para a conta abaixo:
                </p>
                {email && (
                  <div
                    style={{
                      display: 'inline-block',
                      marginTop: '0.65rem',
                      background: '#fff7ed',
                      border: '1px solid #fed7aa',
                      color: '#9a3412',
                      fontWeight: 700,
                      fontSize: '0.82rem',
                      padding: '0.32rem 0.85rem',
                      borderRadius: '999px',
                      wordBreak: 'break-all',
                    }}
                  >
                    {email}
                  </div>
                )}
              </div>

              {(localError || errorMsg) && (
                <div
                  style={{
                    background: '#fef2f2',
                    border: '1px solid #fecaca',
                    color: '#b91c1c',
                    borderRadius: '12px',
                    padding: '0.75rem 0.9rem',
                    fontSize: '0.82rem',
                    fontWeight: 600,
                    marginBottom: '1rem',
                    lineHeight: 1.45,
                  }}
                >
                  {localError || errorMsg}
                </div>
              )}

              <form onSubmit={handleFormSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 700, color: '#334155', marginBottom: '0.4rem' }}>
                    Nova senha
                  </label>
                  <div style={{ position: 'relative' }}>
                    <input
                      type={showPwd ? 'text' : 'password'}
                      required
                      minLength={6}
                      autoFocus
                      autoComplete="new-password"
                      placeholder="Mínimo 6 caracteres"
                      value={newPassword}
                      onChange={(e) => { setNewPassword(e.target.value); setLocalError(''); }}
                      style={{
                        width: '100%',
                        padding: '0.8rem 2.75rem 0.8rem 0.95rem',
                        borderRadius: '12px',
                        border: '1.5px solid #cbd5e1',
                        background: '#f8fafc',
                        fontSize: '0.94rem',
                        color: '#0f172a',
                        outline: 'none',
                        boxSizing: 'border-box',
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPwd(!showPwd)}
                      aria-label="Mostrar ou ocultar senha"
                      style={{
                        position: 'absolute',
                        right: '10px',
                        top: '50%',
                        transform: 'translateY(-50%)',
                        background: 'transparent',
                        border: 'none',
                        color: '#64748b',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        padding: '4px',
                      }}
                    >
                      {showPwd ? (
                        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                          <line x1="1" y1="1" x2="23" y2="23" />
                        </svg>
                      ) : (
                        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                          <circle cx="12" cy="12" r="3" />
                        </svg>
                      )}
                    </button>
                  </div>

                  {newPassword.length > 0 && (
                    <div style={{ marginTop: '0.5rem' }}>
                      <div style={{ display: 'flex', gap: '4px', height: '5px', marginBottom: '0.3rem' }}>
                        {[1, 2, 3, 4].map((lvl) => (
                          <div
                            key={lvl}
                            style={{
                              flex: 1,
                              borderRadius: '999px',
                              background: strength.score >= lvl ? strength.color : '#e2e8f0',
                              transition: 'background 0.2s ease',
                            }}
                          />
                        ))}
                      </div>
                      <div style={{ fontSize: '0.73rem', color: '#64748b', display: 'flex', justifyContent: 'space-between' }}>
                        <span>Segurança: <strong style={{ color: strength.color }}>{strength.label}</strong></span>
                        <span>{newPassword.length >= 6 ? '✓ Mín. 6 caracteres' : 'Faltam caracteres'}</span>
                      </div>
                    </div>
                  )}
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 700, color: '#334155', marginBottom: '0.4rem' }}>
                    Confirmar nova senha
                  </label>
                  <input
                    type={showPwd ? 'text' : 'password'}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    placeholder="Repita a nova senha"
                    value={confirmPassword}
                    onChange={(e) => { setConfirmPassword(e.target.value); setLocalError(''); }}
                    style={{
                      width: '100%',
                      padding: '0.8rem 0.95rem',
                      borderRadius: '12px',
                      border: `1.5px solid ${confirmPassword ? (passwordsMatch ? '#10b981' : '#ef4444') : '#cbd5e1'}`,
                      background: '#f8fafc',
                      fontSize: '0.94rem',
                      color: '#0f172a',
                      outline: 'none',
                      boxSizing: 'border-box',
                    }}
                  />
                  {confirmPassword.length > 0 && (
                    <div style={{ fontSize: '0.73rem', marginTop: '0.3rem', fontWeight: 600, color: passwordsMatch ? '#059669' : '#dc2626' }}>
                      {passwordsMatch ? '✓ As senhas coincidem' : 'As senhas ainda não coincidem'}
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  style={{
                    marginTop: '0.35rem',
                    width: '100%',
                    padding: '0.9rem 1.25rem',
                    borderRadius: '12px',
                    border: 'none',
                    background: submitting ? '#fdba74' : 'linear-gradient(135deg, #FF921C 0%, #EA580C 100%)',
                    color: '#ffffff',
                    fontWeight: 800,
                    fontSize: '0.95rem',
                    cursor: submitting ? 'wait' : 'pointer',
                    boxShadow: '0 10px 22px rgba(255, 146, 28, 0.3)',
                  }}
                >
                  {submitting ? 'Salvando e validando acesso...' : 'Salvar Nova Senha e Entrar'}
                </button>
              </form>
            </>
          )}
        </div>
      </main>

      <footer style={{ textAlign: 'center', padding: '1rem', fontSize: '0.76rem', color: '#94a3b8' }}>
        GESTE • Proteção e Segurança de Conta &copy; {new Date().getFullYear()}
      </footer>
    </div>
  );
}

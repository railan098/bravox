'use client';

import { useCallback, useEffect, useState } from 'react';
import type { SessionInfo } from '../../shared/types';
import { Dashboard } from '../components/Dashboard';
import { Login } from '../components/Login';
import { api, ApiError, setCsrf } from '../lib/api';

export default function AdminPage() {
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const accept = useCallback((info: SessionInfo) => {
    setCsrf(info.csrf);
    setSession(info);
  }, []);

  const check = useCallback(async () => {
    setError(null);
    try {
      accept(await api.session());
    } catch (err) {
      setError((err as ApiError).message);
    }
  }, [accept]);

  useEffect(() => {
    void check();
  }, [check]);

  async function logout() {
    try {
      await api.logout();
    } catch {
      // Mesmo sem resposta, o cookie expira e a tela volta para o login.
    }
    setCsrf('');
    setNotice('Você saiu do painel.');
    setSession({ authenticated: false });
  }

  if (error && !session) {
    return (
      <main className="login">
        <div className="login-card" role="alert">
          <p>{error}</p>
          <button type="button" className="btn btn-primary btn-block" onClick={() => void check()}>
            Tentar novamente
          </button>
        </div>
      </main>
    );
  }
  if (!session) return <p className="loading">Abrindo o painel…</p>;
  if (!session.authenticated) return <Login onSignedIn={accept} notice={notice} />;
  if (!session.is_admin) {
    return (
      <main className="login">
        <div className="login-card">
          <h1>Acesso sem permissão</h1>
          <p>
            A conta {session.email} entrou, mas não tem permissão administrativa. Peça ao responsável pela loja para liberar o
            acesso.
          </p>
          <button type="button" className="btn btn-secondary btn-block" onClick={() => void logout()}>
            Sair
          </button>
        </div>
      </main>
    );
  }
  return (
    <Dashboard
      email={session.email ?? ''}
      onLogout={() => void logout()}
      onSessionLost={() => {
        setCsrf('');
        setNotice('Sua sessão expirou. Entre novamente.');
        setSession({ authenticated: false });
      }}
    />
  );
}

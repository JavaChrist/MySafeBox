import { useState, useEffect } from 'react';
import { LoginForm } from './components/LoginForm';
import { Dashboard } from './components/Dashboard';
import { firebaseAuthService, type AuthUser } from './services/firebase-auth';
import { APIService } from './services/api';
import { UpdatePrompt } from './components/UpdatePrompt';
import { SharePage } from './components/SharePage';

const shareMatch = window.location.pathname.match(/^\/partage\/([A-Za-z0-9_-]+)\/?$/);

function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [apiService, setApiService] = useState<APIService | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Écouter les changements d'authentification Firebase
  useEffect(() => {
    const unsubscribe = firebaseAuthService.onAuthStateChange((authUser) => {
      if (authUser) {
        console.log('👤 Utilisateur connecté:', authUser.email);
        setUser(authUser);
        setApiService(new APIService(authUser));
      } else {
        console.log('👤 Utilisateur déconnecté');
        setUser(null);
        setApiService(null);
      }
      setIsLoading(false);
    });

    // Nettoyage
    return () => unsubscribe();
  }, []);

  // Détection PWA et ajustement safe area
  useEffect(() => {
    const isPWA = window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as any).standalone ||
      document.referrer.includes('android-app://');

    if (isPWA) {
      console.log('📱 Mode PWA détecté - Ajustement safe area');
      document.documentElement.style.setProperty('--pwa-safe-top', '3rem');
      document.body.classList.add('pwa-mode');
    } else {
      console.log('🌐 Mode navigateur détecté');
      document.documentElement.style.setProperty('--pwa-safe-top', '0.5rem');
      document.body.classList.remove('pwa-mode');
    }
  }, []);

  // Gestion de la connexion
  const handleLogin = (loggedUser: AuthUser) => {
    // La mise à jour se fera automatiquement via onAuthStateChange
    console.log('✅ Connexion réussie pour:', loggedUser.email);
  };

  // Gestion de la déconnexion
  const handleLogout = async () => {
    try {
      await firebaseAuthService.logout();
      // La mise à jour se fera automatiquement via onAuthStateChange
    } catch (error) {
      console.error('Erreur déconnexion:', error);
    }
  };

  let screen;
  if (shareMatch) {
    screen = <SharePage shareId={shareMatch[1]} />;
  } else if (isLoading) {
    screen = (
      <div className="min-h-screen bg-gray-900 flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-32 w-32 border-b-2 border-blue-500 mx-auto"></div>
          <p className="text-white mt-4">Chargement...</p>
        </div>
      </div>
    );
  } else if (!user || !apiService) {
    screen = <LoginForm onLogin={handleLogin} />;
  } else {
    screen = (
      <Dashboard
        user={user}
        apiService={apiService}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <>
      {screen}
      <UpdatePrompt />
    </>
  );
}

export default App;
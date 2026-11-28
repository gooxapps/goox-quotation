import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api.ts';
import { auth, googleAuthProvider } from '../lib/firebase.ts';

export interface AppUserProfile {
  id: number;
  uid: string;
  email: string;
  fullName: string | null;
  phone: string | null;
  companyName: string | null;
  billingAddress: string | null;
  customerType: 'individual' | 'business';
  role: 'customer' | 'staff' | 'finance' | 'admin' | 'super_admin';
  isActive: boolean;
}

interface AuthContextValue {
  firebaseUser: User | null;
  profile: AppUserProfile | null;
  permissions: string[];
  hasSuperAdminInSystem: boolean;
  idToken: string | null;
  loading: boolean;
  signInWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  claimInitialAdmin: () => Promise<void>;
  isStaff: boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [idToken, setIdToken] = useState<string | null>(null);
  const [profile, setProfile] = useState<AppUserProfile | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [hasSuperAdminInSystem, setHasSuperAdminInSystem] = useState(true);
  const [loading, setLoading] = useState(true);

  const fetchMe = useCallback(async (user: User) => {
    const token = await user.getIdToken();
    setIdToken(token);
    const data = await apiRequest<{
      user: AppUserProfile;
      permissions: string[];
      hasSuperAdminInSystem: boolean;
    }>('/api/me', { token });
    setProfile(data.user);
    setPermissions(data.permissions);
    setHasSuperAdminInSystem(data.hasSuperAdminInSystem);
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (!user) {
        setIdToken(null);
        setProfile(null);
        setPermissions([]);
        setLoading(false);
        return;
      }
      try {
        await fetchMe(user);
      } catch (err) {
        console.error('Failed to sync user session:', err);
      } finally {
        setLoading(false);
      }
    });
    return () => unsub();
  }, [fetchMe]);

  const signInWithGoogle = useCallback(async () => {
    const cred = await signInWithPopup(auth, googleAuthProvider);
    await fetchMe(cred.user);
  }, [fetchMe]);

  const logout = useCallback(async () => {
    await signOut(auth);
    setProfile(null);
    setIdToken(null);
    setPermissions([]);
  }, []);

  const refreshProfile = useCallback(async () => {
    if (firebaseUser) {
      await fetchMe(firebaseUser);
    }
  }, [firebaseUser, fetchMe]);

  const claimInitialAdmin = useCallback(async () => {
    if (!firebaseUser) return;
    const token = await firebaseUser.getIdToken();
    const res = await apiRequest<{ user: AppUserProfile; permissions: string[] }>(
      '/api/me/claim-initial-admin',
      { method: 'POST', token },
    );
    setProfile(res.user);
    setPermissions(res.permissions);
    setHasSuperAdminInSystem(true);
  }, [firebaseUser]);

  const isStaff = Boolean(
    profile && ['staff', 'finance', 'admin', 'super_admin'].includes(profile.role),
  );

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        permissions,
        hasSuperAdminInSystem,
        idToken,
        loading,
        signInWithGoogle,
        logout,
        refreshProfile,
        claimInitialAdmin,
        isStaff,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { supabase } from '../../lib/supabase'

export type AppRole = 'admin' | 'stock_responsible' | 'requester'

type AuthContextValue = {
  configured: boolean
  loading: boolean
  accessLoading: boolean
  user: User | null
  roles: AppRole[]
  isActive: boolean
  mustChangePassword: boolean
  accessError: string | null
  signIn: (email: string, password: string) => Promise<void>
  signOut: () => Promise<void>
  refreshAccess: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(Boolean(supabase))
  const [accessLoading, setAccessLoading] = useState(false)
  const [roles, setRoles] = useState<AppRole[]>([])
  const [isActive, setIsActive] = useState(false)
  const [mustChangePassword, setMustChangePassword] = useState(false)
  const [accessError, setAccessError] = useState<string | null>(null)

  useEffect(() => {
    if (!supabase) return

    let mounted = true
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) return
      setSession(nextSession)
      setLoading(false)
      if (!nextSession) {
        setRoles([])
        setIsActive(false)
        setMustChangePassword(false)
        setAccessError(null)
      }
    })

    void supabase.auth.getSession().then(({ data, error }) => {
      if (!mounted) return
      if (error) setAccessError('No se pudo recuperar la sesión. Inicia sesión nuevamente.')
      setSession(data.session)
      setLoading(false)
    })

    return () => {
      mounted = false
      subscription.unsubscribe()
    }
  }, [])

  const refreshAccess = useCallback(async () => {
    if (!supabase || !session?.user) return
    setAccessLoading(true)
    setAccessError(null)

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('is_active, must_change_password')
      .eq('user_id', session.user.id)
      .maybeSingle()

    if (profileError || !profile) {
      setIsActive(false)
      setRoles([])
      setAccessError('No se pudo cargar el perfil de acceso. Contacta a un administrador.')
      setAccessLoading(false)
      return
    }

    setIsActive(profile.is_active)
    setMustChangePassword(profile.must_change_password)

    if (!profile.is_active || profile.must_change_password) {
      setRoles([])
      setAccessLoading(false)
      return
    }

    const { data: roleRows, error: roleError } = await supabase
      .from('user_roles')
      .select('role')
      .eq('user_id', session.user.id)

    if (roleError) {
      setRoles([])
      setAccessError('No se pudieron cargar tus permisos. Contacta a un administrador.')
    } else {
      setRoles((roleRows ?? []).map((row) => row.role as AppRole))
    }
    setAccessLoading(false)
  }, [session?.user])

  useEffect(() => {
    if (!session?.user || !supabase) {
      setRoles([])
      setIsActive(false)
      setMustChangePassword(false)
      return
    }
    void refreshAccess()
  }, [refreshAccess, session?.user])

  const signIn = useCallback(async (email: string, password: string) => {
    if (!supabase) throw new Error('La conexión con Supabase no está configurada.')
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (error) throw error
  }, [])

  const signOut = useCallback(async () => {
    if (!supabase) return
    const { error } = await supabase.auth.signOut()
    if (error) throw error
  }, [])

  const value = useMemo<AuthContextValue>(() => ({
    configured: Boolean(supabase),
    loading,
    accessLoading,
    user: session?.user ?? null,
    roles,
    isActive,
    mustChangePassword,
    accessError,
    signIn,
    signOut,
    refreshAccess,
  }), [loading, accessLoading, session?.user, roles, isActive, mustChangePassword, accessError, signIn, signOut, refreshAccess])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth debe usarse dentro de AuthProvider')
  return context
}

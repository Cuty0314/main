import { withSupabase } from 'npm:@supabase/server@1'
import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: corsHeaders })
}

const handler = withSupabase({ auth: 'user' }, async (request, ctx) => {
  if (request.method !== 'POST') return json({ error: 'Método no permitido.' }, 405)
  const userId = ctx.userClaims?.sub
  if (!userId) return json({ error: 'Sesión inválida.' }, 401)

  let body: { currentPassword?: string; newPassword?: string }
  try { body = await request.json() } catch { return json({ error: 'Solicitud inválida.' }, 400) }
  const currentPassword = body.currentPassword ?? ''
  const newPassword = body.newPassword ?? ''
  if (!currentPassword || !newPassword || currentPassword === newPassword) return json({ error: 'La nueva contraseña debe ser distinta de la inicial.' }, 400)

  const { data: profile, error: profileError } = await ctx.supabase
    .from('profiles')
    .select('email, is_active, must_change_password')
    .eq('user_id', userId)
    .maybeSingle()
  if (profileError || !profile || !profile.is_active || !profile.must_change_password) return json({ error: 'La cuenta no requiere este cambio de contraseña.' }, 403)

  const url = Deno.env.get('SUPABASE_URL')
  const publishableKey = Deno.env.get('SUPABASE_PUBLISHABLE_KEY') ?? Deno.env.get('SUPABASE_ANON_KEY')
  if (!url || !publishableKey) return json({ error: 'Configuración de Auth incompleta.' }, 500)
  const verifier = createClient(url, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const { error: passwordCheckError } = await verifier.auth.signInWithPassword({ email: profile.email, password: currentPassword })
  if (passwordCheckError) return json({ error: 'La contraseña inicial no es correcta.' }, 400)

  const { error: updatePasswordError } = await ctx.supabase.auth.updateUser({ password: newPassword })
  if (updatePasswordError) return json({ error: 'La nueva contraseña no cumple la política de Auth.' }, 400)

  const { error: profileUpdateError } = await ctx.supabaseAdmin.from('profiles')
    .update({ must_change_password: false })
    .eq('user_id', userId)
  if (profileUpdateError) return json({ error: 'La contraseña se actualizó, pero no se pudo completar el perfil. Vuelve a iniciar sesión.' }, 500)

  await ctx.supabaseAdmin.from('audit_events').insert({ actor_user_id: userId, target_user_id: userId, event_type: 'user.initial_password_changed' })
  return json({ ok: true })
})

Deno.serve((request) => request.method === 'OPTIONS'
  ? new Response('ok', { headers: corsHeaders })
  : handler(request))

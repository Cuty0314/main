import { withSupabase } from 'npm:@supabase/server@1'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const validRoles = new Set(['admin', 'stock_responsible', 'requester'])

type RequestBody = {
  action?: string
  email?: string
  fullName?: string
  initialPassword?: string
  roles?: string[]
  depotId?: string | null
  userId?: string
}

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: corsHeaders })
}

const handler = withSupabase({ auth: 'user' }, async (request, ctx) => {
  if (request.method !== 'POST') return json({ error: 'Método no permitido.' }, 405)
  const actorId = ctx.userClaims?.sub
  const { data: isAdmin, error: adminCheckError } = await ctx.supabase.rpc('has_app_role', { required_role: 'admin' })
  if (!actorId || adminCheckError || isAdmin !== true) return json({ error: 'Acceso denegado.' }, 403)

  let body: RequestBody
  try { body = await request.json() as RequestBody } catch { return json({ error: 'Solicitud inválida.' }, 400) }

  if (body.action === 'list') {
    const { data: profiles, error: profilesError } = await ctx.supabase
      .from('profiles')
      .select('user_id, email, full_name, is_active, must_change_password, created_at')
      .order('created_at', { ascending: true })
    if (profilesError) return json({ error: 'No se pudieron cargar las cuentas.' }, 500)
    const ids = (profiles ?? []).map((profile) => profile.user_id)
    if (ids.length === 0) return json({ users: [] })

    const [roleResult, assignmentResult] = await Promise.all([
      ctx.supabase.from('user_roles').select('user_id, role').in('user_id', ids),
      ctx.supabase.from('depot_responsibles').select('user_id, depot_id, depots(name, code)').in('user_id', ids),
    ])
    if (roleResult.error || assignmentResult.error) return json({ error: 'No se pudieron cargar los permisos de las cuentas.' }, 500)
    const rolesByUser = new Map<string, string[]>()
    for (const role of roleResult.data ?? []) rolesByUser.set(role.user_id, [...(rolesByUser.get(role.user_id) ?? []), role.role])
    const assignments = new Map((assignmentResult.data ?? []).map((assignment) => [assignment.user_id, assignment]))
    const users = (profiles ?? []).map((profile) => {
      const assignment = assignments.get(profile.user_id)
      const depot = assignment?.depots as { name: string; code: string } | null
      return {
        userId: profile.user_id,
        email: profile.email,
        fullName: profile.full_name,
        isActive: profile.is_active,
        mustChangePassword: profile.must_change_password,
        roles: rolesByUser.get(profile.user_id) ?? [],
        depotId: assignment?.depot_id ?? null,
        depotName: depot?.name ?? null,
        createdAt: profile.created_at,
      }
    })
    return json({ users })
  }

  if (body.action === 'create') {
    const email = body.email?.trim().toLowerCase() ?? ''
    const fullName = body.fullName?.trim() ?? ''
    const initialPassword = body.initialPassword ?? ''
    const roles = [...new Set(body.roles ?? [])]
    const depotId = body.depotId || null
    if (!/^\S+@\S+\.\S+$/.test(email) || !fullName || !initialPassword) return json({ error: 'Completa nombre, correo y contraseña inicial.' }, 400)
    if (roles.length === 0 || roles.some((role) => !validRoles.has(role))) return json({ error: 'Selecciona al menos un rol válido.' }, 400)
    if (roles.includes('stock_responsible') !== Boolean(depotId)) return json({ error: 'El responsable de stock debe tener un depósito único asignado.' }, 400)

    const { data: created, error: createError } = await ctx.supabaseAdmin.auth.admin.createUser({
      email,
      password: initialPassword,
      email_confirm: true,
      user_metadata: { full_name: fullName },
    })
    if (createError || !created.user) return json({ error: 'No se pudo crear la cuenta. Verifica si el correo ya está registrado.' }, 409)

    const userId = created.user.id
    const { error: profileError } = await ctx.supabaseAdmin.from('profiles')
      .update({ full_name: fullName, must_change_password: true })
      .eq('user_id', userId)
    if (profileError) {
      await ctx.supabaseAdmin.auth.admin.deleteUser(userId)
      return json({ error: 'No se pudo configurar el perfil de la cuenta.' }, 500)
    }

    const { error: accessError } = await ctx.supabaseAdmin.rpc('admin_assign_access', {
      target_user_id: userId,
      target_roles: roles,
      target_depot_id: depotId,
      actor_user_id: actorId,
    })
    if (accessError) {
      await ctx.supabaseAdmin.auth.admin.deleteUser(userId)
      return json({ error: 'No se pudo asignar el rol o el depósito. Verifica que el depósito esté libre.' }, 409)
    }

    const { error: auditError } = await ctx.supabaseAdmin.from('audit_events').insert({
      actor_user_id: actorId,
      target_user_id: userId,
      event_type: 'user.created',
      details: { roles },
    })
    if (auditError) {
      await ctx.supabaseAdmin.auth.admin.deleteUser(userId)
      return json({ error: 'No se pudo registrar la auditoría de alta.' }, 500)
    }
    return json({ userId }, 201)
  }

  if (body.action === 'deactivate') {
    if (!body.userId) return json({ error: 'Falta indicar la cuenta.' }, 400)
    const { error: deactivateError } = await ctx.supabaseAdmin.rpc('admin_deactivate_user', {
      target_user_id: body.userId,
      actor_user_id: actorId,
    })
    if (deactivateError) return json({ error: 'No se pudo desactivar la cuenta.' }, 409)

    const { error: banError } = await ctx.supabaseAdmin.auth.admin.updateUserById(body.userId, { ban_duration: '876000h' })
    if (banError) return json({ error: 'La cuenta quedó bloqueada para la aplicación, pero no se pudo bloquear el inicio de sesión. Reintenta la operación.' }, 500)
    return json({ ok: true })
  }

  if (body.action === 'set-access') {
    if (!body.userId || !Array.isArray(body.roles)) return json({ error: 'Datos de permisos inválidos.' }, 400)
    const roles = [...new Set(body.roles)]
    const depotId = body.depotId || null
    if (roles.length === 0 || roles.some((role) => !validRoles.has(role))) return json({ error: 'Selecciona al menos un rol válido.' }, 400)
    if (roles.includes('stock_responsible') !== Boolean(depotId)) return json({ error: 'El responsable de stock debe tener un depósito único asignado.' }, 400)
    const { error } = await ctx.supabaseAdmin.rpc('admin_assign_access', {
      target_user_id: body.userId,
      target_roles: roles,
      target_depot_id: depotId,
      actor_user_id: actorId,
    })
    if (error) return json({ error: 'No se pudo actualizar la asignación. Verifica que el depósito esté libre.' }, 409)
    await ctx.supabaseAdmin.from('audit_events').insert({ actor_user_id: actorId, target_user_id: body.userId, event_type: 'user.access_updated', details: { roles } })
    return json({ ok: true })
  }

  return json({ error: 'Acción no reconocida.' }, 400)
})

Deno.serve((request) => request.method === 'OPTIONS'
  ? new Response('ok', { headers: corsHeaders })
  : handler(request))

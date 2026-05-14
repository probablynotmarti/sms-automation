/**
 * seed.js — creates the Martin CRO account in Supabase Auth.
 *
 * Usage:
 *   SUPABASE_URL=https://xxx.supabase.co \
 *   SUPABASE_SERVICE_ROLE_KEY=eyJ... \
 *   node supabase/seed.js
 *
 * You can find both values in:
 *   Supabase Dashboard → Project Settings → API
 *   (use the "service_role" secret key, NOT the anon key)
 */

import { createClient } from '@supabase/supabase-js'

const url            = process.env.SUPABASE_URL
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!url || !serviceRoleKey) {
  console.error('Error: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set.')
  process.exit(1)
}

const supabase = createClient(url, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
})

async function seed() {
  console.log('Creating CRO account for Martin…')

  const { data, error } = await supabase.auth.admin.createUser({
    email:         'martin@crodashboard.local',
    password:      '123456789',
    email_confirm: true,               // skip e-mail verification
    user_metadata: { username: 'Martin' },
  })

  if (error) {
    if (error.message.includes('already been registered')) {
      console.log('ℹ  User "martin" already exists — nothing to do.')
    } else {
      console.error('✗  Failed:', error.message)
      process.exit(1)
    }
  } else {
    console.log('✓  Created user:', data.user.email)
    console.log('   Username : Martin')
    console.log('   Password : 123456789')
  }
}

seed()

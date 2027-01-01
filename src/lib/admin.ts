import { localDb } from '@/lib/local-db';

export async function adminDeleteRow(table: string, id: string): Promise<{ error: string | null }> {
  const { error } = await localDb.rpc('admin_delete_row', { p_table: table, p_id: id });
  if (error) {
    if (error.message.includes('administrators may')) {
      return { error: 'Only administrators may delete records.' };
    }
    return { error: error.message };
  }
  return { error: null };
}

export async function adminDeleteUser(userId: string): Promise<{ error: string | null }> {
  const { error } = await localDb.rpc('admin_delete_user', { p_user_id: userId });
  if (error) {
    if (error.message.includes('own account')) {
      return { error: 'You cannot delete your own account.' };
    }
    if (error.message.includes('administrators may')) {
      return { error: 'Only administrators may delete user accounts.' };
    }
    return { error: error.message };
  }
  return { error: null };
}

export async function adminCreateStaff(
  email: string,
  username: string,
  password: string,
  fullName: string,
  role: string,
  jobTitle?: string | null,
  restrictions?: Record<string, boolean>
): Promise<{ error: string | null }> {
  const { error } = await localDb.rpc('admin_create_staff', {
    p_email: email,
    p_username: username,
    p_password: password,
    p_full_name: fullName,
    p_role: role,
    p_job_title: jobTitle || null,
    p_dispenser_permissions: restrictions || {},
  });
  if (error) {
    if (error.message.includes('Invalid role')) return { error: 'Invalid staff role.' };
    if (error.message.includes('Password')) return { error: 'Password must be at least 6 characters.' };
    if (error.message.includes('username')) return { error: error.message };
    if (error.message.includes('duplicate') || error.message.includes('already')) {
      return { error: error.message.includes('email') ? 'A user with that email already exists.' : error.message };
    }
    return { error: error.message };
  }
  return { error: null };
}


export async function adminResetPassword(userId: string, newPassword: string, confirmPassword: string): Promise<{ error: string | null }> {
  if (!newPassword || newPassword.length < 6) return { error: 'Password must be at least 6 characters.' };
  if (newPassword !== confirmPassword) return { error: 'The two new passwords do not match.' };
  const { error } = await localDb.rpc('admin_reset_password', { p_user_id: userId, p_password: newPassword, p_confirm_password: confirmPassword });
  if (error) return { error: error.message || 'Could not reset password.' };
  return { error: null };
}

export async function updateMyProfileName(fullName: string): Promise<{ error: string | null }> {
  const name = fullName.trim();
  if (!name) return { error: 'Name is required.' };
  const { error } = await localDb.rpc('update_my_profile', { p_full_name: name });
  if (error) return { error: error.message || 'Could not update your name.' };
  return { error: null };
}

export async function updateMainAdminAccount(input: {
  fullName: string;
  username: string;
  email: string;
  currentPassword: string;
  newPassword?: string;
  confirmPassword?: string;
}): Promise<{ error: string | null }> {
  const { error } = await localDb.rpc('update_main_admin_account', {
    p_full_name: input.fullName,
    p_username: input.username,
    p_email: input.email,
    p_current_password: input.currentPassword,
    p_new_password: input.newPassword || '',
    p_confirm_password: input.confirmPassword || '',
  });
  if (error) return { error: error.message || 'Could not update the main administrator account.' };
  return { error: null };
}

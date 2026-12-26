import { getOwnerHeaders } from '@/lib/access';
import { BACKEND_API } from '@/lib/constants';
import { deleteOnce } from '@/lib/request';

const deleteSessionById = async (sessionId: string, userId?: string): Promise<void> => {
  try {
    await deleteOnce(`${BACKEND_API}/delete-session/${sessionId}`, () => getOwnerHeaders(userId));
  } catch (error) {
    console.error(`Failed to delete session with ID ${sessionId}:`, error);
    throw new Error('Could not delete the session.');
  }
};

export { deleteSessionById };
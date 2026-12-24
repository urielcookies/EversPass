import axios from 'axios';
import { getOwnerHeaders } from '@/lib/access';
import { BACKEND_API } from '@/lib/constants';

const deleteSessionById = async (sessionId: string, userId?: string): Promise<void> => {
  try {
    await axios.delete(`${BACKEND_API}/delete-session/${sessionId}`, { headers: await getOwnerHeaders(userId) });
  } catch (error) {
    console.error(`Failed to delete session with ID ${sessionId}:`, error);
    throw new Error('Could not delete the session.');
  }
};

export { deleteSessionById };
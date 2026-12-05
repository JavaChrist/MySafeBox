import { cleanupShares } from '../server/shares.js';

// Appelée chaque jour par la tâche planifiée de Vercel (vercel.json), qui envoie CRON_SECRET.
export default async function handler(req, res) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
    res.status(401).json({ error: 'Accès refusé' });
    return;
  }

  try {
    const result = await cleanupShares();
    res.setHeader('Cache-Control', 'no-store');
    res.status(result.status).json(result.body);
  } catch (error) {
    console.error('Nettoyage des partages impossible:', error);
    res.status(500).json({ error: 'Nettoyage impossible' });
  }
}

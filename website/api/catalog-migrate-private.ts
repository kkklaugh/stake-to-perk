import {handleSchedule} from '@vercel/schedules';
import {getVercelOidcToken} from '@vercel/oidc';
import * as sdk from '@vercel/blob';
import {runPrivateMigration} from '../ops/catalog-migration-run.mjs';
export const POST=handleSchedule(async metadata=>{
 await runPrivateMigration({metadata,getOidc:getVercelOidcToken,sdk});
});

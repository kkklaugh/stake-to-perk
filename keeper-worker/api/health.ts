import {keeperHealth} from '../health.mjs';
export const GET=(request:Request)=>keeperHealth(request);

import { memoryHttp } from '../../../lib/intelligence/memory/http';

export const runtime = 'nodejs';
export const GET = (request: Request) => memoryHttp(request, 'guest');
export const POST = (request: Request) => memoryHttp(request, 'guest');

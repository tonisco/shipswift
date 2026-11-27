import { getAuth } from "@/server/auth/config"

export async function GET(request: Request): Promise<Response> {
  return getAuth().handler(request)
}

export async function POST(request: Request): Promise<Response> {
  return getAuth().handler(request)
}

export async function PATCH(request: Request): Promise<Response> {
  return getAuth().handler(request)
}

export async function PUT(request: Request): Promise<Response> {
  return getAuth().handler(request)
}

export async function DELETE(request: Request): Promise<Response> {
  return getAuth().handler(request)
}

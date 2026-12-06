'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { UserButton, useUser } from '@clerk/nextjs';
import { Plus, LogIn, Clock, Users, Database, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { checkIsAdminAction } from '@/actions/admin';

const CreateGroupDialog = dynamic(() => import('./CreateGroupDialog'), { ssr: false });
const JoinGroupDialog = dynamic(() => import('./JoinGroupDialog'), { ssr: false });

export default function Navbar() {
  const pathname = usePathname();
  const { user } = useUser();
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isJoinOpen, setIsJoinOpen] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!user?.id) return;
    checkIsAdminAction()
      .then((res) => {
        if (!cancelled && res.success) setIsAdmin(Boolean(res.data.isAdmin));
      })
      .catch(() => { });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const effectiveIsAdmin = Boolean(user?.id) && isAdmin;

  const navItems = [
    { name: 'My Groups', href: '/groups', icon: Users },
    { name: 'Quick Plan', href: '/quick-plan', icon: Sparkles },
    { name: 'History', href: '/history', icon: Clock },
    ...(effectiveIsAdmin ? [{ name: 'Admin Places', href: '/admin/places', icon: Database }] : []),
  ];

  return (
    <header className="sticky top-0 z-50 w-full border-b border-white/10 bg-[#0A0A0C]/92 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">

        {/* Logo */}
        <div className="flex items-center gap-8">
          <Link href="/" className="flex items-center gap-2">
            <span className="text-[17px] font-campus font-bold uppercase tracking-[0.15em] text-white">
              HANG<span className="text-[#DC143C] font-serif-display lowercase italic font-normal">out</span>
            </span>
          </Link>

          {/* Navigation Links */}
          <nav className="hidden md:flex items-center gap-3">
            {navItems.map((item) => {
              const isActive = pathname === item.href;
              return (
                <Link
                  key={item.name}
                  href={item.href}
                  className={cn(
                    "text-[10px] uppercase tracking-[0.12em] font-bold transition-all py-2 px-3 rounded-[7px] flex items-center gap-2",
                    isActive
                      ? "bg-[#DC143C]/10 text-[#ff6b7e] border border-[#DC143C]/30"
                      : "text-neutral-400 hover:bg-white/5 hover:text-white"
                  )}
                >
                  <item.icon className="h-3.5 w-3.5" />
                  {item.name}
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Actions & User profile */}
        <div className="flex items-center gap-3">
          <Button
            onClick={() => setIsCreateOpen(true)}
            size="sm"
            className="hidden sm:flex bg-[#DC143C] hover:bg-[#B80F2E] text-white text-[10px] font-bold uppercase tracking-[0.12em] rounded-[8px] px-4 py-2.5 gap-1.5 transition-all hover:-translate-y-0.5 active:scale-95 cursor-pointer shadow-[0_8px_24px_rgba(220,20,60,0.18)]"
          >
            <Plus className="h-3.5 w-3.5" />
            New Group
          </Button>

          <Button
            onClick={() => setIsJoinOpen(true)}
            size="sm"
            variant="outline"
            className="border-white/15 bg-transparent hover:bg-white/5 text-neutral-300 text-[10px] font-bold uppercase tracking-[0.12em] rounded-[8px] px-4 py-2.5 gap-1.5 transition-all active:scale-95 cursor-pointer"
          >
            <LogIn className="h-3.5 w-3.5 text-[#DC143C]" />
            Join Group
          </Button>

          <div className="pl-2 border-l border-white/10">
            <UserButton
              appearance={{
                elements: {
                  userButtonAvatarBox: 'w-8.5 h-8.5 border border-white/15 rounded-[8px] overflow-hidden',
                }
              }}
            />
          </div>
        </div>
      </div>

      {/* Lazy-mounted global modals */}
      {isCreateOpen && <CreateGroupDialog isOpen={isCreateOpen} onClose={() => setIsCreateOpen(false)} />}
      {isJoinOpen && <JoinGroupDialog isOpen={isJoinOpen} onClose={() => setIsJoinOpen(false)} />}
    </header>
  );
}

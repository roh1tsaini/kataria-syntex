export type StaffLoginRequest = {
  requestId: string;
  claimSecret: string;
  expiresAt: string;
  ticket: string;
};

export type ActiveStaffCode = {
  requestId: string;
  userId: string;
  name: string;
  username: string | null;
  deviceLabel: string;
  expiresAt: string;
  code: string;
};

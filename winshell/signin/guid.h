// Shared GUIDs, registry constants, and NTSTATUS codes for the NEXUS-GRID sign-in Credential Provider V2.
#pragma once

#include <windows.h>

// {CE1E8581-B9B5-5A6C-9708-FA76213D443E}
#define NEXUS_SIGNIN_CLSID_STR L"{CE1E8581-B9B5-5A6C-9708-FA76213D443E}"
#define NEXUS_SIGNIN_REG_KEY   L"SOFTWARE\\NexusGrid\\SignIn"
#define NEXUS_SIGNIN_NAME      L"NEXUS-GRID sign-in"

static const GUID CLSID_NexusSignIn = {
    0xCE1E8581, 0xB9B5, 0x5A6C,
    { 0x97, 0x08, 0xFA, 0x76, 0x21, 0x3D, 0x44, 0x3E }
};

// Explicit interface IDs so linking does not depend on mingw-w64 libuuid coverage.
// ICredentialProvider: {D27C3481-5A1C-45B2-8AAA-C20EBBE8229E}
static const GUID NEXUS_IID_ICredentialProvider = {
    0xd27c3481, 0x5a1c, 0x45b2,
    { 0x8a, 0xaa, 0xc2, 0x0e, 0xbb, 0xe8, 0x22, 0x9e }
};

// ICredentialProviderCredential: {63913A93-40C1-481A-818D-4072FF8C70CC}
static const GUID NEXUS_IID_ICredentialProviderCredential = {
    0x63913a93, 0x40c1, 0x481a,
    { 0x81, 0x8d, 0x40, 0x72, 0xff, 0x8c, 0x70, 0xcc }
};

// ICredentialProviderCredential2: {FD672C54-40EA-4D6E-9B49-CFB1A7507BD7}
static const GUID NEXUS_IID_ICredentialProviderCredential2 = {
    0xfd672c54, 0x40ea, 0x4d6e,
    { 0x9b, 0x49, 0xcf, 0xb1, 0xa7, 0x50, 0x7b, 0xd7 }
};

// ICredentialProviderEvents: {34201E5A-A787-41A3-A5A4-BD6DCF2A854E}
static const GUID NEXUS_IID_ICredentialProviderEvents = {
    0x34201e5a, 0xa787, 0x41a3,
    { 0xa5, 0xa4, 0xbd, 0x6d, 0xcf, 0x2a, 0x85, 0x4e }
};

// NTSTATUS values (defined here to avoid windows.h / ntstatus.h conflicts in mingw-w64).
#ifndef STATUS_SUCCESS
#define STATUS_SUCCESS                      ((NTSTATUS)0x00000000L)
#endif
#ifndef STATUS_NO_LOGON_SERVERS
#define STATUS_NO_LOGON_SERVERS             ((NTSTATUS)0xC000005EL)
#endif
#ifndef STATUS_PRIVILEGE_NOT_HELD
#define STATUS_PRIVILEGE_NOT_HELD           ((NTSTATUS)0xC0000061L)
#endif
#ifndef STATUS_NO_SUCH_USER
#define STATUS_NO_SUCH_USER                 ((NTSTATUS)0xC0000064L)
#endif
#ifndef STATUS_WRONG_PASSWORD
#define STATUS_WRONG_PASSWORD               ((NTSTATUS)0xC000006AL)
#endif
#ifndef STATUS_LOGON_FAILURE
#define STATUS_LOGON_FAILURE                ((NTSTATUS)0xC000006DL)
#endif
#ifndef STATUS_ACCOUNT_RESTRICTION
#define STATUS_ACCOUNT_RESTRICTION          ((NTSTATUS)0xC000006EL)
#endif
#ifndef STATUS_INVALID_LOGON_HOURS
#define STATUS_INVALID_LOGON_HOURS          ((NTSTATUS)0xC000006FL)
#endif
#ifndef STATUS_INVALID_WORKSTATION
#define STATUS_INVALID_WORKSTATION          ((NTSTATUS)0xC0000070L)
#endif
#ifndef STATUS_PASSWORD_EXPIRED
#define STATUS_PASSWORD_EXPIRED             ((NTSTATUS)0xC0000071L)
#endif
#ifndef STATUS_ACCOUNT_DISABLED
#define STATUS_ACCOUNT_DISABLED             ((NTSTATUS)0xC0000072L)
#endif
#ifndef STATUS_TIME_DIFFERENCE_AT_DC
#define STATUS_TIME_DIFFERENCE_AT_DC        ((NTSTATUS)0xC0000133L)
#endif
#ifndef STATUS_LOGON_TYPE_NOT_GRANTED
#define STATUS_LOGON_TYPE_NOT_GRANTED       ((NTSTATUS)0xC000015BL)
#endif
#ifndef STATUS_TRUSTED_DOMAIN_FAILURE
#define STATUS_TRUSTED_DOMAIN_FAILURE       ((NTSTATUS)0xC000018CL)
#endif
#ifndef STATUS_TRUSTED_RELATIONSHIP_FAILURE
#define STATUS_TRUSTED_RELATIONSHIP_FAILURE ((NTSTATUS)0xC000018DL)
#endif
#ifndef STATUS_NETLOGON_NOT_STARTED
#define STATUS_NETLOGON_NOT_STARTED         ((NTSTATUS)0xC0000192L)
#endif
#ifndef STATUS_ACCOUNT_EXPIRED
#define STATUS_ACCOUNT_EXPIRED              ((NTSTATUS)0xC0000193L)
#endif
#ifndef STATUS_PASSWORD_MUST_CHANGE
#define STATUS_PASSWORD_MUST_CHANGE         ((NTSTATUS)0xC0000224L)
#endif
#ifndef STATUS_DOMAIN_CONTROLLER_NOT_FOUND
#define STATUS_DOMAIN_CONTROLLER_NOT_FOUND  ((NTSTATUS)0xC0000233L)
#endif
#ifndef STATUS_ACCOUNT_LOCKED_OUT
#define STATUS_ACCOUNT_LOCKED_OUT           ((NTSTATUS)0xC0000234L)
#endif
#ifndef STATUS_NETWORK_UNREACHABLE
#define STATUS_NETWORK_UNREACHABLE          ((NTSTATUS)0xC000023CL)
#endif

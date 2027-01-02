UPDATE passport_organization_members
SET organization_username = 'VTX-MEM-' || upper(hex(randomblob(5)))
WHERE organization_username = '' OR organization_username IS NULL;

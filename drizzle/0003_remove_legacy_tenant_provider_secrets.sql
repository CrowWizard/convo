UPDATE tenant_provider_configs
SET config = config - 'apiKey',
    updated_at = NOW()
WHERE config ? 'apiKey';

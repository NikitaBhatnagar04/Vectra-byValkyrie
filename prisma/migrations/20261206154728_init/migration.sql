-- CreateTable
CREATE TABLE "Organization" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "region" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Organization_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RolePermission" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "permissionKey" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RolePermission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "passwordHash" TEXT,
    "inviteTokenHash" TEXT,
    "inviteExpiresAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'Active',
    "phone" TEXT,
    "jobTitle" TEXT,
    "isSyntheticDemo" BOOLEAN NOT NULL DEFAULT false,
    "lastLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Store" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "address" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "managerName" TEXT,
    "status" TEXT NOT NULL DEFAULT 'Active',
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "timezone" TEXT,
    "openingHours" JSONB,
    "evDemandIndex" INTEGER NOT NULL DEFAULT 70,
    "suvDemandIndex" INTEGER NOT NULL DEFAULT 70,
    "sedanDemandIndex" INTEGER NOT NULL DEFAULT 70,
    "serviceBayUtilization" INTEGER NOT NULL DEFAULT 65,
    "partsInStock" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "avgTurnDays" INTEGER NOT NULL DEFAULT 45,
    "activeAgedUnits" INTEGER NOT NULL DEFAULT 0,
    "isSyntheticDemo" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Store_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserStoreAssignment" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserStoreAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Vehicle" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "vin" TEXT NOT NULL,
    "registrationNumber" TEXT,
    "make" TEXT,
    "modelName" TEXT NOT NULL,
    "variant" TEXT,
    "trim" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "powertrain" TEXT NOT NULL,
    "vehicleCategory" TEXT,
    "storeId" TEXT NOT NULL,
    "selectedDestinationId" TEXT,
    "assignedEmployeeId" TEXT,
    "acquisitionDate" TEXT,
    "inventoryDate" TEXT,
    "acquisitionCost" DOUBLE PRECISION,
    "vehicleCondition" TEXT,
    "operationalStatus" TEXT NOT NULL DEFAULT 'Available',
    "daysInInventory" INTEGER NOT NULL,
    "riskTier" TEXT NOT NULL,
    "predictedMedianDays" INTEGER NOT NULL,
    "confidenceLow" INTEGER NOT NULL,
    "confidenceHigh" INTEGER NOT NULL,
    "dailyHoldingCost" DOUBLE PRECISION NOT NULL,
    "listPrice" DOUBLE PRECISION NOT NULL,
    "marketBenchmarkPrice" DOUBLE PRECISION NOT NULL,
    "anomalyScore" DOUBLE PRECISION NOT NULL,
    "imageUrl" TEXT,
    "approvalStatus" TEXT NOT NULL DEFAULT 'Pending Approval',
    "rejectionReason" TEXT,
    "eventsJson" JSONB NOT NULL DEFAULT '[]',
    "isSyntheticDemo" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Vehicle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VehicleDiagnosis" (
    "id" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "extractedAt" TEXT NOT NULL,
    "reportAgeDays" INTEGER NOT NULL,
    "freshness" TEXT NOT NULL,
    "completenessScore" INTEGER NOT NULL,
    "consistencyCheck" TEXT NOT NULL,
    "batterySoH" DOUBLE PRECISION,
    "batteryChemistry" TEXT,
    "thermalHealth" TEXT,
    "odometerAtReport" INTEGER NOT NULL,
    "currentOdometer" INTEGER NOT NULL,
    "anomalyFlag" BOOLEAN NOT NULL DEFAULT false,
    "anomalyReason" TEXT,
    "ocrConfidence" DOUBLE PRECISION NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VehicleDiagnosis_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShapBlocker" (
    "id" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "factor" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "impactDays" DOUBLE PRECISION NOT NULL,
    "ruleCode" TEXT NOT NULL,
    "evidence" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShapBlocker_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecoveryStrategy" (
    "id" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "expectedProceeds" DOUBLE PRECISION NOT NULL,
    "estimatedDays" INTEGER NOT NULL,
    "repairCost" DOUBLE PRECISION NOT NULL,
    "transferCost" DOUBLE PRECISION NOT NULL,
    "actionCost" DOUBLE PRECISION NOT NULL,
    "usesRepair" BOOLEAN NOT NULL,
    "usesTransfer" BOOLEAN NOT NULL,
    "feasible" BOOLEAN NOT NULL DEFAULT true,
    "infeasibilityReason" TEXT,
    "notes" TEXT NOT NULL,

    CONSTRAINT "RecoveryStrategy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DealershipTransfer" (
    "id" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "fromStoreId" TEXT NOT NULL,
    "toStoreId" TEXT NOT NULL,
    "segmentDemandIndex" INTEGER NOT NULL,
    "expectedDaysAtStore" INTEGER NOT NULL,
    "transferCost" DOUBLE PRECISION NOT NULL,
    "transitDays" INTEGER NOT NULL,
    "hasRequiredPart" BOOLEAN NOT NULL DEFAULT false,
    "partName" TEXT,
    "partEtaDays" INTEGER,
    "compositeScore" INTEGER NOT NULL,
    "feasible" BOOLEAN NOT NULL DEFAULT true,
    "rationale" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Candidate',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DealershipTransfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EvidenceDocument" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "recoveryCaseId" TEXT,
    "originalName" TEXT NOT NULL,
    "storageName" TEXT NOT NULL,
    "filePath" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "category" TEXT NOT NULL,
    "isImage" BOOLEAN NOT NULL DEFAULT false,
    "uploadedBy" TEXT NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EvidenceDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecoveryCase" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "vehicleModelName" TEXT NOT NULL,
    "originatingStoreId" TEXT NOT NULL,
    "originatingStoreName" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "createdByName" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "problemCategory" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "interventionReason" TEXT NOT NULL,
    "observations" TEXT NOT NULL,
    "evidenceDocIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "inspectionJson" JSONB,
    "selectedStrategyKey" TEXT,
    "selectedDestinationStoreId" TEXT,
    "selectedPartsSourceId" TEXT,
    "partsPlanNote" TEXT,
    "estimatedCost" DOUBLE PRECISION,
    "estimatedTimelineDays" INTEGER,
    "strategyRationale" TEXT,
    "executionUpdatesJson" JSONB NOT NULL DEFAULT '[]',
    "statusHistoryJson" JSONB NOT NULL DEFAULT '[]',
    "finalOutcomeJson" JSONB,
    "isSyntheticDemo" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RecoveryCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinancialCalculation" (
    "id" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "recoveryCaseId" TEXT,
    "recommendedKey" TEXT NOT NULL,
    "recommendedLabel" TEXT NOT NULL,
    "selectedKey" TEXT NOT NULL,
    "selectedLabel" TEXT NOT NULL,
    "expectedProceeds" DOUBLE PRECISION NOT NULL,
    "holdingCost" DOUBLE PRECISION NOT NULL,
    "actionCost" DOUBLE PRECISION NOT NULL,
    "netRecovery" DOUBLE PRECISION NOT NULL,
    "benefitVsDoNothing" DOUBLE PRECISION NOT NULL,
    "estimatedDays" INTEGER NOT NULL,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FinancialCalculation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ManagerApproval" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "recoveryCaseId" TEXT,
    "reviewerId" TEXT NOT NULL,
    "reviewerName" TEXT NOT NULL,
    "decision" TEXT NOT NULL,
    "reason" TEXT,
    "reviewedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ManagerApproval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecoveryTask" (
    "id" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "recoveryCaseId" TEXT,
    "title" TEXT NOT NULL,
    "owner" TEXT NOT NULL,
    "assignedEmployeeId" TEXT,
    "store" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Pending',
    "dueDay" INTEGER NOT NULL,
    "completionNotes" TEXT,
    "evidenceDocId" TEXT,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RecoveryTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PartInventory" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "storeRefId" TEXT,
    "storeName" TEXT NOT NULL,
    "partCode" TEXT NOT NULL,
    "partName" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "compatibleCategories" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "quantity" INTEGER NOT NULL,
    "unitPrice" DOUBLE PRECISION NOT NULL,
    "leadTimeDays" INTEGER NOT NULL,
    "availability" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "supplierNote" TEXT,
    "isSyntheticDemo" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PartInventory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "userName" TEXT NOT NULL,
    "userRole" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "affectedRecordId" TEXT NOT NULL,
    "affectedRecordLabel" TEXT NOT NULL,
    "storeId" TEXT,
    "storeName" TEXT,
    "previousValue" TEXT,
    "newValue" TEXT,
    "details" TEXT,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportMetadata" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "generatedByUserId" TEXT NOT NULL,
    "generatedByName" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "storeScope" TEXT NOT NULL,
    "dateFrom" TEXT,
    "dateTo" TEXT,
    "vehicleCount" INTEGER NOT NULL,
    "totalExpectedNetRecovery" DOUBLE PRECISION NOT NULL,
    "totalPotentialUplift" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReportMetadata_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RolePermission_organizationId_role_idx" ON "RolePermission"("organizationId", "role");

-- CreateIndex
CREATE UNIQUE INDEX "RolePermission_organizationId_role_permissionKey_key" ON "RolePermission"("organizationId", "role", "permissionKey");

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "User_organizationId_role_idx" ON "User"("organizationId", "role");

-- CreateIndex
CREATE INDEX "User_status_idx" ON "User"("status");

-- CreateIndex
CREATE INDEX "Store_organizationId_status_idx" ON "Store"("organizationId", "status");

-- CreateIndex
CREATE INDEX "UserStoreAssignment_storeId_idx" ON "UserStoreAssignment"("storeId");

-- CreateIndex
CREATE UNIQUE INDEX "UserStoreAssignment_userId_storeId_key" ON "UserStoreAssignment"("userId", "storeId");

-- CreateIndex
CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session"("tokenHash");

-- CreateIndex
CREATE INDEX "Session_userId_idx" ON "Session"("userId");

-- CreateIndex
CREATE INDEX "Session_expiresAt_idx" ON "Session"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Vehicle_vin_key" ON "Vehicle"("vin");

-- CreateIndex
CREATE UNIQUE INDEX "Vehicle_registrationNumber_key" ON "Vehicle"("registrationNumber");

-- CreateIndex
CREATE INDEX "Vehicle_organizationId_storeId_idx" ON "Vehicle"("organizationId", "storeId");

-- CreateIndex
CREATE INDEX "Vehicle_riskTier_approvalStatus_idx" ON "Vehicle"("riskTier", "approvalStatus");

-- CreateIndex
CREATE UNIQUE INDEX "VehicleDiagnosis_vehicleId_key" ON "VehicleDiagnosis"("vehicleId");

-- CreateIndex
CREATE INDEX "ShapBlocker_vehicleId_idx" ON "ShapBlocker"("vehicleId");

-- CreateIndex
CREATE UNIQUE INDEX "RecoveryStrategy_vehicleId_key_key" ON "RecoveryStrategy"("vehicleId", "key");

-- CreateIndex
CREATE INDEX "DealershipTransfer_toStoreId_idx" ON "DealershipTransfer"("toStoreId");

-- CreateIndex
CREATE UNIQUE INDEX "DealershipTransfer_vehicleId_toStoreId_key" ON "DealershipTransfer"("vehicleId", "toStoreId");

-- CreateIndex
CREATE INDEX "EvidenceDocument_vehicleId_idx" ON "EvidenceDocument"("vehicleId");

-- CreateIndex
CREATE INDEX "EvidenceDocument_storeId_idx" ON "EvidenceDocument"("storeId");

-- CreateIndex
CREATE INDEX "RecoveryCase_organizationId_originatingStoreId_idx" ON "RecoveryCase"("organizationId", "originatingStoreId");

-- CreateIndex
CREATE INDEX "RecoveryCase_vehicleId_idx" ON "RecoveryCase"("vehicleId");

-- CreateIndex
CREATE INDEX "RecoveryCase_status_idx" ON "RecoveryCase"("status");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialCalculation_recoveryCaseId_key" ON "FinancialCalculation"("recoveryCaseId");

-- CreateIndex
CREATE INDEX "FinancialCalculation_vehicleId_idx" ON "FinancialCalculation"("vehicleId");

-- CreateIndex
CREATE INDEX "ManagerApproval_vehicleId_idx" ON "ManagerApproval"("vehicleId");

-- CreateIndex
CREATE INDEX "ManagerApproval_recoveryCaseId_idx" ON "ManagerApproval"("recoveryCaseId");

-- CreateIndex
CREATE INDEX "RecoveryTask_vehicleId_idx" ON "RecoveryTask"("vehicleId");

-- CreateIndex
CREATE INDEX "RecoveryTask_status_idx" ON "RecoveryTask"("status");

-- CreateIndex
CREATE INDEX "PartInventory_storeId_idx" ON "PartInventory"("storeId");

-- CreateIndex
CREATE UNIQUE INDEX "PartInventory_organizationId_storeId_partCode_key" ON "PartInventory"("organizationId", "storeId", "partCode");

-- CreateIndex
CREATE INDEX "AuditLog_organizationId_timestamp_idx" ON "AuditLog"("organizationId", "timestamp");

-- CreateIndex
CREATE INDEX "AuditLog_category_idx" ON "AuditLog"("category");

-- CreateIndex
CREATE INDEX "AuditLog_storeId_idx" ON "AuditLog"("storeId");

-- CreateIndex
CREATE INDEX "ReportMetadata_organizationId_createdAt_idx" ON "ReportMetadata"("organizationId", "createdAt");

-- AddForeignKey
ALTER TABLE "RolePermission" ADD CONSTRAINT "RolePermission_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Store" ADD CONSTRAINT "Store_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserStoreAssignment" ADD CONSTRAINT "UserStoreAssignment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserStoreAssignment" ADD CONSTRAINT "UserStoreAssignment_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Vehicle" ADD CONSTRAINT "Vehicle_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Vehicle" ADD CONSTRAINT "Vehicle_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Vehicle" ADD CONSTRAINT "Vehicle_assignedEmployeeId_fkey" FOREIGN KEY ("assignedEmployeeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VehicleDiagnosis" ADD CONSTRAINT "VehicleDiagnosis_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShapBlocker" ADD CONSTRAINT "ShapBlocker_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecoveryStrategy" ADD CONSTRAINT "RecoveryStrategy_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealershipTransfer" ADD CONSTRAINT "DealershipTransfer_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealershipTransfer" ADD CONSTRAINT "DealershipTransfer_fromStoreId_fkey" FOREIGN KEY ("fromStoreId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealershipTransfer" ADD CONSTRAINT "DealershipTransfer_toStoreId_fkey" FOREIGN KEY ("toStoreId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvidenceDocument" ADD CONSTRAINT "EvidenceDocument_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvidenceDocument" ADD CONSTRAINT "EvidenceDocument_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvidenceDocument" ADD CONSTRAINT "EvidenceDocument_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvidenceDocument" ADD CONSTRAINT "EvidenceDocument_recoveryCaseId_fkey" FOREIGN KEY ("recoveryCaseId") REFERENCES "RecoveryCase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecoveryCase" ADD CONSTRAINT "RecoveryCase_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecoveryCase" ADD CONSTRAINT "RecoveryCase_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecoveryCase" ADD CONSTRAINT "RecoveryCase_originatingStoreId_fkey" FOREIGN KEY ("originatingStoreId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecoveryCase" ADD CONSTRAINT "RecoveryCase_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialCalculation" ADD CONSTRAINT "FinancialCalculation_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialCalculation" ADD CONSTRAINT "FinancialCalculation_recoveryCaseId_fkey" FOREIGN KEY ("recoveryCaseId") REFERENCES "RecoveryCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ManagerApproval" ADD CONSTRAINT "ManagerApproval_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ManagerApproval" ADD CONSTRAINT "ManagerApproval_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ManagerApproval" ADD CONSTRAINT "ManagerApproval_recoveryCaseId_fkey" FOREIGN KEY ("recoveryCaseId") REFERENCES "RecoveryCase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ManagerApproval" ADD CONSTRAINT "ManagerApproval_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecoveryTask" ADD CONSTRAINT "RecoveryTask_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecoveryTask" ADD CONSTRAINT "RecoveryTask_recoveryCaseId_fkey" FOREIGN KEY ("recoveryCaseId") REFERENCES "RecoveryCase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecoveryTask" ADD CONSTRAINT "RecoveryTask_assignedEmployeeId_fkey" FOREIGN KEY ("assignedEmployeeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartInventory" ADD CONSTRAINT "PartInventory_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartInventory" ADD CONSTRAINT "PartInventory_storeRefId_fkey" FOREIGN KEY ("storeRefId") REFERENCES "Store"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportMetadata" ADD CONSTRAINT "ReportMetadata_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportMetadata" ADD CONSTRAINT "ReportMetadata_generatedByUserId_fkey" FOREIGN KEY ("generatedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

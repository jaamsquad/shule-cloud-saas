import { Request, Response } from 'express';
import { getMetaDb } from '../lib/mongodb';
import { Db, ObjectId } from 'mongodb';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';

// User and Tenant always live in the meta database.
// Staff/students live in the institution's isolated database.
const getInstDb = (req: Request): Db => (req as any).tenantDb || getMetaDb();

export const login = async (req: Request, res: Response) => {
    const { email, password, subdomain } = req.body;
    const metaDb = getMetaDb();
    const instDb = getInstDb(req);

    let tenantId = req.tenantContext?.tenantId;

    if (subdomain) {
        const tenant = await metaDb.collection('Tenant').findOne({ subdomain: subdomain.toLowerCase() });
        if (tenant) {
            tenantId = tenant._id.toString();
        } else {
            return res.status(404).json({ message: 'School not found' });
        }
    }

    if (!tenantId) {
        return res.status(400).json({ message: 'Tenant context missing. Please access via your school subdomain.' });
    }

    try {
        let user: any = null;
        user = await metaDb.collection('User').findOne({ email, tenantId: new ObjectId(tenantId) })
            || await metaDb.collection('User').findOne({ email, tenantId });
        if (!user) user = await metaDb.collection('User').findOne({ email });

        if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
            return res.status(401).json({ message: 'Invalid credentials' });
        }

        let role = (user.role || user.designation || 'school_admin').toLowerCase();
        let staffInfo: any = null;
        try {
            staffInfo = await instDb.collection('staff').findOne({ email: user.email });
            if (staffInfo) {
                const designation = (staffInfo.designation || '').toLowerCase();
                if (designation.includes('teacher') || staffInfo.isTeachingStaff) role = 'teacher';
            }
        } catch (_) {}
        if (staffInfo?.portalLoginEnabled === false) {
            return res.status(403).json({ message: 'Staff portal access is currently restricted by the school.' });
        }

        const userName = (user.name || (user.firstName ? `${user.firstName} ${user.lastName || ''}`.trim() : null)
            || staffInfo?.employeeName || user.email.split('@')[0]);

        // ── Portal assignment ────────────────────────────────────────────────
        // Teachers (and staff assigned to the teacher portal) are redirected to the
        // teacher portal with an SSO token — no second login. Admin-only staff stay.
        const portalAccess = (staffInfo?.portalAccess || 'both').toLowerCase();
        const isTeacher = !!staffInfo && (
            /teacher/i.test(String(staffInfo.designation || '')) || role === 'teacher'
            || (Array.isArray(staffInfo.roles) && staffInfo.roles.some((r: string) => /teacher/i.test(r)))
            || staffInfo.isTeachingStaff === true
            || (Array.isArray(staffInfo.subjectAssignments) && staffInfo.subjectAssignments.length > 0)
            || (Array.isArray(staffInfo.specializedSubjects) && staffInfo.specializedSubjects.length > 0)
        );
        if (staffInfo && (portalAccess === 'staff' || (isTeacher && portalAccess !== 'admin'))) {
            const sub = (subdomain || req.tenantContext?.tenantSubdomain || '').toLowerCase();
            const staffToken = jwt.sign(
                { staffId: staffInfo._id.toString(), username: staffInfo.portalUsername, role: staffInfo.role || 'teacher', name: staffInfo.employeeName || userName },
                process.env.JWT_SECRET || 'shulecloud_student_secret_2024',
                { expiresIn: '7d' }
            );
            return res.json({
                redirectPortal: 'staff',
                subdomain: sub,
                sso: {
                    token: staffToken,
                    staff: { _id: staffInfo._id.toString(), name: staffInfo.employeeName || userName, designation: staffInfo.designation, email: staffInfo.email, phone: staffInfo.phone },
                },
            });
        }

        const token = jwt.sign(
            { sub: user._id.toString(), email: user.email, tenantId, role, name: userName },
            process.env.JWT_SECRET || 'secret',
            { expiresIn: '7d' }
        );

        const { finishSchoolLogin } = await import('../lib/schoolLogin');
        return finishSchoolLogin(req, res, {
            access_token: token,
            user: { id: user._id.toString(), email: user.email, name: userName, role, staffId: staffInfo?._id?.toString() || null, portalAccess }
        }, { kind: 'user', id: user._id.toString(), tenantId, email: user.email, name: userName, adminApp: true, twoFactorEnabled: !!user.twoFactorEnabled });
    } catch (error) {
        console.error('Login Error:', error);
        return res.status(500).json({ message: 'Login failed' });
    }
};

export const getTenantProfile = async (req: Request, res: Response) => {
    const tenantId = req.tenantContext?.tenantId;
    if (!tenantId) return res.status(400).json({ message: 'Tenant context missing' });
    try {
        const tenant = await getMetaDb().collection('Tenant').findOne({ _id: new ObjectId(tenantId) });
        if (!tenant) return res.status(404).json({ message: 'Tenant not found' });
        res.json(tenant);
    } catch (error: any) {
        res.status(500).json({ message: error.message });
    }
};

export const updateTenantProfile = async (req: Request, res: Response) => {
    const tenantId = req.tenantContext?.tenantId;
    if (!tenantId) return res.status(400).json({ message: 'Tenant context missing' });
    try {
        const data = { ...req.body, updatedAt: new Date() };
        delete data._id;
        delete data.subdomain;
        delete data.shulecloudId;   // assigned by the platform, never by the school

        // School coordinates are saved as a pair so a half-complete map pin can
        // never be returned to the live tracking map.
        if (data.schoolLat !== undefined || data.schoolLng !== undefined) {
            const clearLocation = (data.schoolLat == null || data.schoolLat === '')
                && (data.schoolLng == null || data.schoolLng === '');
            if (clearLocation) {
                data.schoolLat = null;
                data.schoolLng = null;
            } else {
                const lat = Number(data.schoolLat);
                const lng = Number(data.schoolLng);
                if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
                    return res.status(400).json({ message: 'Choose a valid school location on the map.' });
                }
                data.schoolLat = lat;
                data.schoolLng = lng;
            }
        }
        const result = await getMetaDb().collection('Tenant').updateOne(
            { _id: new ObjectId(tenantId) },
            { $set: data }
        );
        if (result.matchedCount === 0) return res.status(404).json({ message: 'Tenant not found' });
        // The driver app still reads its school start pin from this tenant-local
        // profile collection, so keep that value in sync with Institute Profile.
        if ((data.schoolLat !== undefined || data.schoolLng !== undefined) && (req as any).tenantDb) {
            await (req as any).tenantDb.collection('school_profile').updateOne(
                {},
                { $set: { lat: data.schoolLat, lng: data.schoolLng, updatedAt: new Date() } },
                { upsert: true },
            );
        }
        if (data.schoolType !== undefined) { const { forgetDisabledApps } = await import('../lib/permissions'); forgetDisabledApps(tenantId); }
        if (data.genderComposition !== undefined) { const { forgetGenderComposition } = await import('../lib/genderPolicy'); forgetGenderComposition(tenantId); }
        res.json({ message: 'Profile updated successfully' });
    } catch (error: any) {
        res.status(500).json({ message: error.message });
    }
};

export const updateUser = async (req: Request, res: Response) => {
    const tenantId = req.tenantContext?.tenantId;
    if (!tenantId) return res.status(400).json({ message: 'Tenant context missing' });
    try {
        const { id } = req.params;
        const { email, password } = req.body;
        const updateData: any = { updatedAt: new Date() };
        if (email) updateData.email = email;
        if (password) updateData.passwordHash = await bcrypt.hash(password, 10);
        const result = await getMetaDb().collection('User').updateOne(
            { _id: new ObjectId(id), tenantId: new ObjectId(tenantId) },
            { $set: updateData }
        );
        if (result.matchedCount === 0) return res.status(404).json({ message: 'User not found' });
        res.json({ message: 'User updated successfully' });
    } catch (error: any) {
        res.status(500).json({ message: error.message });
    }
};

export const deleteUser = async (req: Request, res: Response) => {
    const tenantId = req.tenantContext?.tenantId;
    if (!tenantId) return res.status(400).json({ message: 'Tenant context missing' });
    try {
        const { id } = req.params;
        const result = await getMetaDb().collection('User').deleteOne({
            _id: new ObjectId(id),
            tenantId: new ObjectId(tenantId)
        });
        if (result.deletedCount === 0) return res.status(404).json({ message: 'User not found' });
        res.json({ message: 'User deleted successfully' });
    } catch (error: any) {
        res.status(500).json({ message: error.message });
    }
};

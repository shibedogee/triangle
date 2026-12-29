// A flat, number-only interface over Box2D's C API, for JavaScript.
//
// JavaScript names a body by its slot: a small number that it picks itself and keeps for the life
// of the body. After a step it finds the results in two arrays in memory, so it needs no call per
// body: `BodyState`, indexed by slot, and `ContactEvent`. index.ts describes both layouts.

#include "box2d/box2d.h"

#include <math.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define EXPORT( name ) __attribute__( ( export_name( #name ) ) ) name

// ---------------------------------------------------------------------------------------------
// Parts of the C library that Box2D links but has no use for here. Its log messages would need the
// whole of printf, and its profiler a clock from JavaScript.

int vsnprintf( char* buffer, size_t size, const char* format, va_list arguments )
{
	(void)format;
	(void)arguments;
	if ( size > 0 )
	{
		buffer[0] = 0;
	}
	return 0;
}

// What the compiler makes of a call to printf that has no floating-point arguments.
int iprintf( const char* format, ... )
{
	(void)format;
	return 0;
}

double emscripten_get_now( void )
{
	return 0.0;
}

// ---------------------------------------------------------------------------------------------
// Memory

// Box2D does not check for a failed allocation. Stopping here beats writing to address 0.
static void* checked( void* memory )
{
	if ( memory == NULL )
	{
		__builtin_trap();
	}
	return memory;
}

static void* allocate( size_t size, int alignment )
{
	return checked( aligned_alloc( (size_t)alignment, size ) );
}

static void release( void* memory, size_t size )
{
	(void)size;
	free( memory );
}

// Returns `array` with room for at least `count` elements. The new elements are zero.
static void* reserve( void* array, int* capacity, int count, size_t elementSize )
{
	if ( count <= *capacity )
	{
		return array;
	}

	int newCapacity = b2MaxInt( count, b2MaxInt( 16, 2 * *capacity ) );
	char* memory = checked( realloc( array, newCapacity * elementSize ) );
	memset( memory + *capacity * elementSize, 0, ( newCapacity - *capacity ) * elementSize );
	*capacity = newCapacity;
	return memory;
}

// ---------------------------------------------------------------------------------------------
// Hash table from four integers to an index. Open addressing with linear probing.

typedef struct Key
{
	int32_t a, b, c, d;
} Key;

typedef struct Entry
{
	Key key;
	// The index plus one, so that 0 means empty.
	int value;
} Entry;

typedef struct Table
{
	Entry* entries;
	int capacity;
	int count;
} Table;

static uint32_t hashKey( Key key )
{
	uint32_t hash = (uint32_t)key.a * 0x9E3779B1u;
	hash = ( hash ^ ( hash >> 15 ) ^ (uint32_t)key.b ) * 0x85EBCA77u;
	hash = ( hash ^ ( hash >> 13 ) ^ (uint32_t)key.c ) * 0xC2B2AE3Du;
	hash = ( hash ^ ( hash >> 16 ) ^ (uint32_t)key.d ) * 0x27D4EB2Fu;
	return hash ^ ( hash >> 15 );
}

// The entry that holds the key, or the empty one where it belongs.
static Entry* findEntry( const Table* table, Key key )
{
	uint32_t mask = (uint32_t)table->capacity - 1;
	uint32_t i = hashKey( key ) & mask;
	while ( table->entries[i].value != 0 && memcmp( &table->entries[i].key, &key, sizeof( Key ) ) != 0 )
	{
		i = ( i + 1 ) & mask;
	}
	return table->entries + i;
}

static int lookUp( const Table* table, Key key )
{
	return table->capacity == 0 ? -1 : findEntry( table, key )->value - 1;
}

static void insert( Table* table, Key key, int index )
{
	if ( 2 * ( table->count + 1 ) > table->capacity )
	{
		Table larger = { .capacity = b2MaxInt( 32, 2 * table->capacity ), .count = table->count };
		larger.entries = checked( calloc( larger.capacity, sizeof( Entry ) ) );
		for ( int i = 0; i < table->capacity; ++i )
		{
			if ( table->entries[i].value != 0 )
			{
				*findEntry( &larger, table->entries[i].key ) = table->entries[i];
			}
		}
		free( table->entries );
		*table = larger;
	}

	*findEntry( table, key ) = (Entry){ key, index + 1 };
	table->count += 1;
}

static void erase( Table* table, Key key )
{
	uint32_t mask = (uint32_t)table->capacity - 1;
	uint32_t hole = (uint32_t)( findEntry( table, key ) - table->entries );

	// Move later entries back into the hole when a search for them would start at or before it.
	for ( uint32_t i = ( hole + 1 ) & mask; table->entries[i].value != 0; i = ( i + 1 ) & mask )
	{
		uint32_t home = hashKey( table->entries[i].key ) & mask;
		if ( ( ( i - home ) & mask ) >= ( ( i - hole ) & mask ) )
		{
			table->entries[hole] = table->entries[i];
			hole = i;
		}
	}

	table->entries[hole] = (Entry){ 0 };
	table->count -= 1;
}

// ---------------------------------------------------------------------------------------------
// Worlds

typedef struct BodyState
{
	float x, y, rotation;
	// The same before the last step, for drawing between two steps.
	float previousX, previousY, previousRotation;
	float velocityX, velocityY, angularVelocity;
} BodyState;

typedef struct ContactEvent
{
	int32_t slotA, shapeA, slotB, shapeB;
	int32_t flags;
	// Unit vector from body A to body B. Zero for sensors and when the contact ends.
	float normalX, normalY;
} ContactEvent;

enum
{
	contactBegan = 1,
	contactIsSensor = 2,
};

// build.sh gives this name to printf.
int ignorePrint( const char* format, ... )
{
	(void)format;
	return 0;
}

typedef struct HitEvent
{
	int32_t slotA, shapeA, slotB, shapeB;
	// Unit vector from body A to body B.
	float normalX, normalY;
	float x, y;
	float speed;
} HitEvent;

// Two shapes that touch. Several Box2D contacts can join the same two: a chain is many segments
// for Box2D, and two sensors each report the other.
typedef struct Pair
{
	// Slot and shape index of A, then of B. A has the lower slot.
	Key key;
	int count;
	b2Vec2 normal;
	bool isSensor;
	// What JavaScript was told last.
	bool reported;
	// Waits in `changedPairs`.
	bool changed;
	// Where its hit of this step is in `hits`, plus one.
	int hit;
} Pair;

// A shape as JavaScript sees it, named by its place in `shapes` plus one. A chain is many shapes for
// Box2D.
typedef struct ShapeEntry
{
	b2ShapeId shape;
	b2ChainId chain;
	bool isChain;
} ShapeEntry;

typedef struct World
{
	b2WorldId id;

	// Indexed by slot. Null ids mark free slots.
	b2BodyId* bodies;
	BodyState* states;
	int bodyCapacity;
	int stateCapacity;

	// Slots of the bodies that moved in the last step.
	int* moved;
	int movedCount;
	int movedCapacity;

	Pair* pairs;
	int pairCount;
	int pairCapacity;
	int* freePairs;
	int freePairCount;
	int freePairCapacity;
	int* changedPairs;
	int changedPairCount;
	int changedPairCapacity;

	// The pair that a Box2D contact belongs to, by the contact's index.
	int* contactPairs;
	int contactPairCapacity;
	// From `Pair.key` to the pair.
	Table pairTable;
	// From the ids of a sensor and its visitor to the pair.
	Table overlapTable;

	ContactEvent* events;
	int eventCount;
	int eventCapacity;
	int touchingCount;

	HitEvent* hits;
	int hitCount;
	int hitCapacity;

	ShapeEntry* shapes;
	int shapeCount;
	int shapeCapacity;
	int* freeShapes;
	int freeShapeCount;
	int freeShapeCapacity;

	// Indexed by the joint's slot, which JavaScript picks. Null ids mark free slots.
	b2JointId* joints;
	int jointCapacity;
	// Slots of the joints that had to hold more than they can in the last step.
	int* strained;
	int strainedCount;
	int strainedCapacity;

	// What joints to the world hold on to. It is made when the first one needs it.
	b2BodyId ground;
} World;

// The flag of a shape that stands beside its index in the user data.
enum
{
	shapeOneWay = 1 << 24,
	shapeIndexMask = shapeOneWay - 1,
};

static int getSlot( b2BodyId body )
{
	return (int)(intptr_t)b2Body_GetUserData( body );
}

static int getShapeIndex( b2ShapeId shape )
{
	return (int)(intptr_t)b2Shape_GetUserData( shape ) & shapeIndexMask;
}

static bool isOneWay( b2ShapeId shape )
{
	return ( (int)(intptr_t)b2Shape_GetUserData( shape ) & shapeOneWay ) != 0;
}

// Away from the solid side of a one-way platform. y points down.
static b2Vec2 getUp( b2ShapeId shape )
{
	return b2RotateVector( b2Body_GetRotation( b2Shape_GetBody( shape ) ), (b2Vec2){ 0.0f, -1.0f } );
}

// How fast the other body goes up, as seen from the platform.
static float getRise( b2ShapeId platform, b2ShapeId other, b2Pos point, b2Vec2 up )
{
	b2Vec2 velocity = b2Body_GetWorldPointVelocity( b2Shape_GetBody( other ), point );
	b2Vec2 base = b2Body_GetWorldPointVelocity( b2Shape_GetBody( platform ), point );
	return b2Dot( b2Sub( velocity, base ), up );
}

// How long the present step takes, and which one it is.
static float stepTime = 0.0f;
static int stepNumber = 0;

// Which bodies stood on which one-way platforms, by the hash of both shapes, and in which step.
// Two pairs with the same place are rare, and the later one then only loses the memory of the other.
typedef struct Held
{
	uint64_t platform;
	uint64_t other;
	int step;
} Held;
enum
{
	heldCapacity = 4096,
};
static Held held[heldCapacity];

static Held* getHeld( b2ShapeId platform, b2ShapeId other )
{
	uint64_t hash = ( b2StoreShapeId( platform ) * 31 + b2StoreShapeId( other ) ) * 0x9E3779B97F4A7C15ull;
	return held + ( hash >> 52 );
}

// Something that comes from above lands on the platform. Everything else goes through it, and so
// does what is inside already. What falls fast can get into it within one step, and is then pushed
// out over some more.
static bool holds( b2ShapeId platform, b2ShapeId other, b2Pos point, b2Vec2 normal, float separation )
{
	b2Vec2 up = getUp( platform );
	float rise = getRise( platform, other, point, up );
	Held* memory = getHeld( platform, other );
	bool wasHeld = memory->step >= stepNumber - 1 && memory->platform == b2StoreShapeId( platform ) &&
				   memory->other == b2StoreShapeId( other );
	float depth = 0.05f - 1.1f * stepTime * b2MinFloat( rise, 0.0f );
	// What was pushed out of the platform still rises a little, which is not a jump.
	bool result = b2Dot( normal, up ) > 0.5f && rise < ( wasHeld && separation < -0.01f ? 4.0f : 0.1f ) &&
				  ( wasHeld || separation > -depth );
	if ( result )
	{
		*memory = (Held){ b2StoreShapeId( platform ), b2StoreShapeId( other ), stepNumber };
	}
	return result;
}

static void onPreSolve( b2ShapeId shapeA, b2ShapeId shapeB, b2Manifold* manifold, void* context )
{
	(void)context;
	b2Pos position = b2Body_GetPosition( b2Shape_GetBody( shapeA ) );
	float separation = FLT_MAX;
	b2Vec2 anchor = b2Vec2_zero;
	for ( int i = 0; i < manifold->pointCount; ++i )
	{
		if ( manifold->points[i].separation < separation )
		{
			separation = manifold->points[i].separation;
			anchor = manifold->points[i].anchorA;
		}
	}
	b2Pos point = b2OffsetPos( position, anchor );
	if ( isOneWay( shapeA ) && holds( shapeA, shapeB, point, manifold->normal, separation ) == false )
	{
		manifold->pointCount = 0;
	}
	else if ( isOneWay( shapeB ) && holds( shapeB, shapeA, point, b2Neg( manifold->normal ), separation ) == false )
	{
		manifold->pointCount = 0;
	}
}

// The same for bodies that are so fast that they would pass the platform within a step.
static bool onPreContinuous( b2ShapeId shapeA, b2ShapeId shapeB, b2Pos point, b2Vec2 normal, void* context )
{
	(void)context;
	if ( isOneWay( shapeA ) )
	{
		return holds( shapeA, shapeB, point, normal, 0.0f );
	}
	return isOneWay( shapeB ) == false || holds( shapeB, shapeA, point, b2Neg( normal ), 0.0f );
}

World* EXPORT( createWorld )( float gravityX, float gravityY )
{
	b2SetAllocator( allocate, release );

	b2WorldDef def = b2DefaultWorldDef();
	def.gravity = (b2Vec2){ gravityX, gravityY };
	b2WorldId id = b2CreateWorld( &def );
	if ( B2_IS_NULL( id ) )
	{
		return NULL;
	}

	World* world = checked( calloc( 1, sizeof( World ) ) );
	world->id = id;
	b2World_SetPreSolveCallback( id, onPreSolve, onPreContinuous, world );
	return world;
}

void EXPORT( destroyWorld )( World* world )
{
	b2DestroyWorld( world->id );
	free( world->bodies );
	free( world->states );
	free( world->moved );
	free( world->pairs );
	free( world->freePairs );
	free( world->changedPairs );
	free( world->contactPairs );
	free( world->pairTable.entries );
	free( world->overlapTable.entries );
	free( world->events );
	free( world->hits );
	free( world->shapes );
	free( world->freeShapes );
	free( world->joints );
	free( world->strained );
	free( world );
}

void EXPORT( setGravity )( World* world, float x, float y )
{
	b2Vec2 gravity = b2World_GetGravity( world->id );
	if ( gravity.x == x && gravity.y == y )
	{
		return;
	}

	b2World_SetGravity( world->id, (b2Vec2){ x, y } );

	// Box2D would leave resting bodies asleep, hanging in the air.
	for ( int slot = 0; slot < world->bodyCapacity; ++slot )
	{
		if ( B2_IS_NON_NULL( world->bodies[slot] ) )
		{
			b2Body_SetAwake( world->bodies[slot], true );
		}
	}
}

void EXPORT( setHitSpeed )( World* world, float speed )
{
	b2World_SetHitEventThreshold( world->id, speed );
}

int EXPORT( getAwakeCount )( World* world )
{
	return b2World_GetAwakeBodyCount( world->id );
}

// Pairs of solid shapes that touch.
int EXPORT( getTouchingCount )( World* world )
{
	return world->touchingCount;
}

// Both arrays can move in memory: the states when a body is created, the events in a step.
BodyState* EXPORT( getBodyStates )( World* world )
{
	return world->states;
}

ContactEvent* EXPORT( getContactEvents )( World* world )
{
	return world->events;
}

// Hits of the last step.
int EXPORT( getHitCount )( World* world )
{
	return world->hitCount;
}

HitEvent* EXPORT( getHitEvents )( World* world )
{
	return world->hits;
}

// Joints that had to hold more than they can in the last step.
int EXPORT( getStrainedCount )( World* world )
{
	return world->strainedCount;
}

int* EXPORT( getStrainedJoints )( World* world )
{
	return world->strained;
}

// Where functions with several numbers as a result leave them.
static float output[8];

float* EXPORT( getOutput )( void )
{
	return output;
}

static void writeOutput( float a, float b, float c, float d )
{
	output[0] = a;
	output[1] = b;
	output[2] = c;
	output[3] = d;
}

// ---------------------------------------------------------------------------------------------
// Bodies

// The C library's functions, compiled into this module, give the same result on every device.
// They are used in place of b2MakeRot and b2Rot_GetAngle, which are fast but off by up to 0.001
// radians, so that a rotation reads back as it was set.
static b2Rot makeRotation( float angle )
{
	return b2NormalizeRot( (b2Rot){ cosf( angle ), sinf( angle ) } );
}

static float getAngle( b2Rot rotation )
{
	return atan2f( rotation.s, rotation.c );
}

static void readVelocity( World* world, int slot )
{
	b2Vec2 velocity = b2Body_GetLinearVelocity( world->bodies[slot] );
	world->states[slot].velocityX = velocity.x;
	world->states[slot].velocityY = velocity.y;
	world->states[slot].angularVelocity = b2Body_GetAngularVelocity( world->bodies[slot] );
}

enum
{
	bodyFixedRotation = 1,
	bodyBullet = 2,
	bodyCanSleep = 4,
};

void EXPORT( createBody )( World* world, int slot, int type, float x, float y, float rotation, int flags,
						   float gravityScale, float linearDamping, float angularDamping )
{
	world->bodies = reserve( world->bodies, &world->bodyCapacity, slot + 1, sizeof( b2BodyId ) );
	world->states = reserve( world->states, &world->stateCapacity, slot + 1, sizeof( BodyState ) );

	b2BodyDef def = b2DefaultBodyDef();
	def.type = (b2BodyType)type;
	def.position = (b2Pos){ x, y };
	def.rotation = makeRotation( rotation );
	def.fixedRotation = ( flags & bodyFixedRotation ) != 0;
	def.isBullet = ( flags & bodyBullet ) != 0;
	def.enableSleep = ( flags & bodyCanSleep ) != 0;
	def.gravityScale = gravityScale;
	def.linearDamping = linearDamping;
	def.angularDamping = angularDamping;
	def.userData = (void*)(intptr_t)slot;

	float angle = getAngle( def.rotation );
	world->bodies[slot] = b2CreateBody( world->id, &def );
	world->states[slot] = (BodyState){ x, y, angle, x, y, angle, 0.0f, 0.0f, 0.0f };
}

// The slot may be used again after two more steps: the next one still reports the end of the
// body's contacts.
void EXPORT( destroyBody )( World* world, int slot )
{
	b2DestroyBody( world->bodies[slot] );
	world->bodies[slot] = b2_nullBodyId;
}

// Call this once all shapes are added. Returns the mass.
float EXPORT( updateMass )( World* world, int slot )
{
	b2Body_UpdateMassFromShapes( world->bodies[slot] );
	return b2Body_GetMass( world->bodies[slot] );
}

enum
{
	teleportX = 1,
	teleportY = 2,
	teleportRotation = 4,
};

// Moves the body at once. `parts` says which of the three numbers to use. The others keep their
// value from before the last step, so a body that is moved along one axis is still drawn moving
// smoothly along the other.
void EXPORT( teleport )( World* world, int slot, int parts, float x, float y, float rotation )
{
	b2BodyId body = world->bodies[slot];
	BodyState* state = world->states + slot;
	b2WorldTransform transform = b2Body_GetTransform( body );
	if ( parts & teleportX )
	{
		transform.p.x = state->x = state->previousX = x;
	}
	if ( parts & teleportY )
	{
		transform.p.y = state->y = state->previousY = y;
	}
	if ( parts & teleportRotation )
	{
		transform.q = makeRotation( rotation );
		state->rotation = state->previousRotation = getAngle( transform.q );
	}

	// Box2D would leave the body asleep in its new place, and what rested on it hanging in the air.
	b2Body_WakeTouching( body );
	b2Body_SetTransform( body, transform.p, transform.q );
	b2Body_SetAwake( body, true );
}

void EXPORT( setVelocity )( World* world, int slot, float x, float y )
{
	b2Body_SetLinearVelocity( world->bodies[slot], (b2Vec2){ x, y } );
	readVelocity( world, slot );
}

void EXPORT( setAngularVelocity )( World* world, int slot, float angularVelocity )
{
	b2Body_SetAngularVelocity( world->bodies[slot], angularVelocity );
	readVelocity( world, slot );
}

void EXPORT( setGravityScale )( World* world, int slot, float gravityScale )
{
	b2BodyId body = world->bodies[slot];
	if ( b2Body_GetGravityScale( body ) != gravityScale )
	{
		b2Body_SetGravityScale( body, gravityScale );
		b2Body_SetAwake( body, true );
	}
}

void EXPORT( setBodyType )( World* world, int slot, int type )
{
	b2Body_SetType( world->bodies[slot], (b2BodyType)type );
	readVelocity( world, slot );
}

void EXPORT( setDamping )( World* world, int slot, float linear, float angular )
{
	b2Body_SetLinearDamping( world->bodies[slot], linear );
	b2Body_SetAngularDamping( world->bodies[slot], angular );
}

void EXPORT( setFixedRotation )( World* world, int slot, int isFixed )
{
	b2Body_SetFixedRotation( world->bodies[slot], isFixed != 0 );
	readVelocity( world, slot );
}

void EXPORT( setBullet )( World* world, int slot, int isBullet )
{
	b2Body_SetBullet( world->bodies[slot], isBullet != 0 );
}

void EXPORT( setEnabled )( World* world, int slot, int isEnabled )
{
	if ( isEnabled != 0 )
	{
		b2Body_Enable( world->bodies[slot] );
	}
	else
	{
		b2Body_Disable( world->bodies[slot] );
	}
}

void EXPORT( enableHits )( World* world, int slot )
{
	b2Body_EnableHitEvents( world->bodies[slot], true );
}

// Sets the velocity that brings the body to a place within `seconds`.
void EXPORT( moveTo )( World* world, int slot, float x, float y, float rotation, float seconds )
{
	b2WorldTransform target = { { x, y }, makeRotation( rotation ) };
	b2Body_SetTargetTransform( world->bodies[slot], target, seconds, true );
	readVelocity( world, slot );
}

// Writes x and y of the velocity.
void EXPORT( getVelocityAt )( World* world, int slot, float x, float y )
{
	b2Vec2 velocity = b2Body_GetWorldPointVelocity( world->bodies[slot], (b2Pos){ x, y } );
	writeOutput( velocity.x, velocity.y, 0.0f, 0.0f );
}

// Writes x and y.
void EXPORT( getCenterOfMass )( World* world, int slot )
{
	b2Pos center = b2Body_GetWorldCenter( world->bodies[slot] );
	writeOutput( center.x, center.y, 0.0f, 0.0f );
}

static b2ShapeId* ownShapes;
static int ownShapeCapacity;

// All shapes of a body as Box2D counts them. Valid until the next call.
static int findShapes( b2BodyId body )
{
	int count = b2Body_GetShapeCount( body );
	ownShapes = reserve( ownShapes, &ownShapeCapacity, count, sizeof( b2ShapeId ) );
	return b2Body_GetShapes( body, ownShapes, count );
}

static b2AABB getShapeBounds( b2ShapeId shape, b2WorldTransform transform )
{
	switch ( b2Shape_GetType( shape ) )
	{
		case b2_circleShape:
		{
			b2Circle circle = b2Shape_GetCircle( shape );
			return b2ComputeCircleBounds( &circle, transform );
		}
		case b2_capsuleShape:
		{
			b2Capsule capsule = b2Shape_GetCapsule( shape );
			return b2ComputeCapsuleBounds( &capsule, transform );
		}
		case b2_polygonShape:
		{
			b2Polygon polygon = b2Shape_GetPolygon( shape );
			return b2ComputePolygonBounds( &polygon, transform );
		}
		case b2_segmentShape:
		{
			b2Segment segment = b2Shape_GetSegment( shape );
			return b2ComputeSegmentBounds( &segment, transform );
		}
		default:
		{
			b2Segment segment = b2Shape_GetChainSegment( shape ).segment;
			return b2ComputeSegmentBounds( &segment, transform );
		}
	}
}

// Writes the smallest x and y and then the largest. Box2D's own bounds of a body have a margin.
// Call it only for bodies with a shape.
void EXPORT( getBounds )( World* world, int slot )
{
	b2WorldTransform transform = b2Body_GetTransform( world->bodies[slot] );
	int count = findShapes( world->bodies[slot] );
	b2AABB box = getShapeBounds( ownShapes[0], transform );
	for ( int i = 1; i < count; ++i )
	{
		box = b2AABB_Union( box, getShapeBounds( ownShapes[i], transform ) );
	}
	writeOutput( box.lowerBound.x, box.lowerBound.y, box.upperBound.x, box.upperBound.y );
}

void EXPORT( applyForceAt )( World* world, int slot, float x, float y, float pointX, float pointY )
{
	b2Body_ApplyForce( world->bodies[slot], (b2Vec2){ x, y }, (b2Pos){ pointX, pointY }, true );
}

void EXPORT( applyImpulseAt )( World* world, int slot, float x, float y, float pointX, float pointY )
{
	b2Body_ApplyLinearImpulse( world->bodies[slot], (b2Vec2){ x, y }, (b2Pos){ pointX, pointY }, true );
	readVelocity( world, slot );
}

void EXPORT( applyAngularImpulse )( World* world, int slot, float impulse )
{
	b2Body_ApplyAngularImpulse( world->bodies[slot], impulse, true );
	readVelocity( world, slot );
}

void EXPORT( applyBuoyancy )( World* world, int slot, float surfaceY, float density, float flowX, float linearDrag,
							  float angularDrag )
{
	int count = findShapes( world->bodies[slot] );
	b2Vec2 up = { 0.0f, -1.0f };
	b2Pos surface = { 0.0f, surfaceY };
	for ( int i = 0; i < count; ++i )
	{
		b2Shape_ApplyBuoyancy( ownShapes[i], up, surface, density, (b2Vec2){ flowX, 0.0f }, linearDrag, angularDrag, true );
	}
}

void EXPORT( applyWind )( World* world, int slot, float x, float y, float drag, float lift )
{
	int count = findShapes( world->bodies[slot] );
	for ( int i = 0; i < count; ++i )
	{
		b2Shape_ApplyWind( ownShapes[i], (b2Vec2){ x, y }, drag, lift, true );
	}
}

void EXPORT( applyForce )( World* world, int slot, float x, float y )
{
	b2Body_ApplyForceToCenter( world->bodies[slot], (b2Vec2){ x, y }, true );
}

void EXPORT( applyTorque )( World* world, int slot, float torque )
{
	b2Body_ApplyTorque( world->bodies[slot], torque, true );
}

void EXPORT( applyImpulse )( World* world, int slot, float x, float y )
{
	b2Body_ApplyLinearImpulseToCenter( world->bodies[slot], (b2Vec2){ x, y }, true );
	readVelocity( world, slot );
}

int EXPORT( isAwake )( World* world, int slot )
{
	return b2Body_IsAwake( world->bodies[slot] );
}

void EXPORT( setAwake )( World* world, int slot, int awake )
{
	b2Body_SetAwake( world->bodies[slot], awake != 0 );

	// The bodies that touch it fall asleep with it, which takes the speed of all of them.
	for ( int i = 0; i < world->bodyCapacity; ++i )
	{
		if ( B2_IS_NON_NULL( world->bodies[i] ) )
		{
			readVelocity( world, i );
		}
	}
}

// ---------------------------------------------------------------------------------------------
// Shapes. `defineShape` sets the material and the filter of the shapes that are added next. The
// others return a number that stands for the shape from then on, or 0 when Box2D refuses it.
// `index` is the shape's number within its body, which events and queries report.

static b2ShapeDef shapeDef;
static int shapeFlags;

void EXPORT( defineShape )( float density, float friction, float bounce, float rollingResistance, float surfaceSpeed,
							int isSensor, int oneWay, uint32_t categoryLow, uint32_t categoryHigh, uint32_t maskLow,
							uint32_t maskHigh )
{
	shapeDef = b2DefaultShapeDef();
	shapeDef.density = density;
	shapeDef.material.friction = friction;
	shapeDef.material.restitution = bounce;
	shapeDef.material.rollingResistance = rollingResistance;
	// Box2D counts the other way round, because y points up there.
	shapeDef.material.tangentSpeed = -surfaceSpeed;
	shapeDef.isSensor = isSensor != 0;
	shapeDef.filter.categoryBits = (uint64_t)categoryHigh << 32 | categoryLow;
	shapeDef.filter.maskBits = (uint64_t)maskHigh << 32 | maskLow;
	shapeDef.enableContactEvents = true;
	shapeDef.enableSensorEvents = true;
	shapeDef.enablePreSolveEvents = oneWay != 0;
	shapeDef.updateBodyMass = false;
	shapeFlags = oneWay != 0 ? shapeOneWay : 0;
}

static int addShape( World* world, ShapeEntry entry )
{
	if ( entry.isChain ? B2_IS_NULL( entry.chain ) : B2_IS_NULL( entry.shape ) )
	{
		return 0;
	}

	int place = 0;
	if ( world->freeShapeCount > 0 )
	{
		place = world->freeShapes[--world->freeShapeCount];
	}
	else
	{
		place = world->shapeCount++;
		world->shapes = reserve( world->shapes, &world->shapeCapacity, world->shapeCount, sizeof( ShapeEntry ) );
	}
	world->shapes[place] = entry;
	return place + 1;
}

// Call this for each shape of a body that was destroyed, too: it only frees the number then.
void EXPORT( destroyShape )( World* world, int shape )
{
	ShapeEntry entry = world->shapes[shape - 1];
	if ( entry.isChain )
	{
		if ( b2Chain_IsValid( entry.chain ) )
		{
			b2DestroyChain( entry.chain );
		}
	}
	else if ( b2Shape_IsValid( entry.shape ) )
	{
		b2DestroyShape( entry.shape, false );
	}

	world->freeShapes = reserve( world->freeShapes, &world->freeShapeCapacity, world->freeShapeCount + 1, sizeof( int ) );
	world->freeShapes[world->freeShapeCount++] = shape - 1;
}

int EXPORT( addCircle )( World* world, int slot, int index, float x, float y, float radius )
{
	shapeDef.userData = (void*)(intptr_t)( index | shapeFlags );
	b2Circle circle = { { x, y }, radius };
	return addShape( world, (ShapeEntry){ .shape = b2CreateCircleShape( world->bodies[slot], &shapeDef, &circle ) } );
}

int EXPORT( addBox )( World* world, int slot, int index, float x, float y, float angle, float halfWidth,
					  float halfHeight )
{
	shapeDef.userData = (void*)(intptr_t)( index | shapeFlags );
	b2Polygon box = b2MakeOffsetBox( halfWidth, halfHeight, (b2Vec2){ x, y }, makeRotation( angle ) );
	return addShape( world, (ShapeEntry){ .shape = b2CreatePolygonShape( world->bodies[slot], &shapeDef, &box ) } );
}

// `halfLength` is the distance from the center to the center of each round end.
int EXPORT( addCapsule )( World* world, int slot, int index, float x, float y, float angle, float halfLength,
						  float radius )
{
	shapeDef.userData = (void*)(intptr_t)( index | shapeFlags );
	b2Transform transform = { { x, y }, makeRotation( angle ) };
	b2Capsule capsule = {
		b2TransformPoint( transform, (b2Vec2){ 0.0f, -halfLength } ),
		b2TransformPoint( transform, (b2Vec2){ 0.0f, halfLength } ),
		radius,
	};
	return addShape( world, (ShapeEntry){ .shape = b2CreateCapsuleShape( world->bodies[slot], &shapeDef, &capsule ) } );
}

static b2Vec2* points;
static int pointCapacity;

// Room for the points of the next polygon or chain, as pairs of floats.
b2Vec2* EXPORT( reservePoints )( int count )
{
	points = reserve( points, &pointCapacity, count, sizeof( b2Vec2 ) );
	return points;
}

int EXPORT( addPolygon )( World* world, int slot, int index, float x, float y, float angle, int pointCount )
{
	b2Hull hull = b2ComputeHull( points, pointCount );
	if ( hull.count == 0 )
	{
		return 0;
	}

	shapeDef.userData = (void*)(intptr_t)( index | shapeFlags );
	b2Polygon polygon = b2MakeOffsetPolygon( &hull, (b2Vec2){ x, y }, makeRotation( angle ) );
	return addShape( world, (ShapeEntry){ .shape = b2CreatePolygonShape( world->bodies[slot], &shapeDef, &polygon ) } );
}

// The point that gives an open chain a square corner at its end: one meter into the solid side.
static b2Vec2 makeEndGhost( b2Vec2 end, b2Vec2 from, b2Vec2 to )
{
	return b2Sub( end, b2RightPerp( b2Normalize( b2Sub( to, from ) ) ) );
}

int EXPORT( addChain )( World* world, int slot, int index, float x, float y, float angle, int pointCount,
						int isLoop )
{
	b2Transform transform = { { x, y }, makeRotation( angle ) };
	for ( int i = 0; i < pointCount; ++i )
	{
		points[i] = b2TransformPoint( transform, points[i] );
	}

	b2ChainDef def = b2DefaultChainDef();
	def.userData = (void*)(intptr_t)index;
	def.points = points;
	def.pointCount = pointCount;
	def.ghost1 = makeEndGhost( points[0], points[0], points[1] );
	def.ghost2 = makeEndGhost( points[pointCount - 1], points[pointCount - 2], points[pointCount - 1] );
	def.isLoop = isLoop != 0;
	def.materials = &shapeDef.material;
	def.materialCount = 1;
	def.filter = shapeDef.filter;
	def.enableSensorEvents = true;
	return addShape( world, (ShapeEntry){ .chain = b2CreateChain( world->bodies[slot], &def ), .isChain = true } );
}

// The parts of a shape, as Box2D counts them. Valid until the next call.
static int findParts( World* world, int shape )
{
	ShapeEntry entry = world->shapes[shape - 1];
	int count = entry.isChain ? b2Chain_GetSegmentCount( entry.chain ) : 1;
	ownShapes = reserve( ownShapes, &ownShapeCapacity, count, sizeof( b2ShapeId ) );
	if ( entry.isChain )
	{
		return b2Chain_GetSegments( entry.chain, ownShapes, count );
	}
	ownShapes[0] = entry.shape;
	return 1;
}

void EXPORT( setShapeMaterial )( World* world, int shape, float friction, float bounce, float rollingResistance,
								 float surfaceSpeed )
{
	ShapeEntry entry = world->shapes[shape - 1];
	b2SurfaceMaterial material = b2DefaultSurfaceMaterial();
	material.friction = friction;
	material.restitution = bounce;
	material.rollingResistance = rollingResistance;
	material.tangentSpeed = -surfaceSpeed;
	if ( entry.isChain )
	{
		b2Chain_SetAllSurfaceMaterials( entry.chain, &material );
	}
	else
	{
		b2Shape_SetSurfaceMaterial( entry.shape, &material );
	}
}

// Call `updateMass` after it.
void EXPORT( setShapeDensity )( World* world, int shape, float density )
{
	if ( world->shapes[shape - 1].isChain == false )
	{
		b2Shape_SetDensity( world->shapes[shape - 1].shape, density, false );
	}
}

void EXPORT( setShapeFilter )( World* world, int shape, uint32_t categoryLow, uint32_t categoryHigh, uint32_t maskLow,
							   uint32_t maskHigh )
{
	int count = findParts( world, shape );
	for ( int i = 0; i < count; ++i )
	{
		b2Filter filter = b2Shape_GetFilter( ownShapes[i] );
		filter.categoryBits = (uint64_t)categoryHigh << 32 | categoryLow;
		filter.maskBits = (uint64_t)maskHigh << 32 | maskLow;
		b2Shape_SetFilter( ownShapes[i], filter );
	}
}

int EXPORT( shapeContains )( World* world, int shape, float x, float y )
{
	ShapeEntry entry = world->shapes[shape - 1];
	return entry.isChain == false && b2Shape_TestPoint( entry.shape, (b2Pos){ x, y } );
}

// Writes x and y of the point of the shape that is nearest to a place.
void EXPORT( getNearestPoint )( World* world, int shape, float x, float y )
{
	int count = findParts( world, shape );
	b2Pos target = { x, y };
	float best = FLT_MAX;
	for ( int i = 0; i < count; ++i )
	{
		b2Pos point = b2Shape_GetClosestPoint( ownShapes[i], target );
		float distance = b2LengthSquared( b2SubPos( point, target ) );
		if ( distance < best )
		{
			best = distance;
			writeOutput( point.x, point.y, 0.0f, 0.0f );
		}
	}
}

// ---------------------------------------------------------------------------------------------
// Joints

// What JavaScript fills in before `createJoint`. All are 4 bytes. Angles are in radians.
typedef struct JointSettings
{
	// Where the joint holds each body, relative to it, and the directions that count as angle 0.
	float anchorAX, anchorAY, angleA;
	float anchorBX, anchorBY, angleB;
	int32_t collide;
	// 0 never breaks.
	float breakForce;
	// 0 hertz is stiff.
	float hertz, damping;
	int32_t hasLimits;
	float lower, upper;
	int32_t hasMotor;
	float motorSpeed, maxMotor;
	float length;
} JointSettings;

static JointSettings jointSettings;

JointSettings* EXPORT( getJointSettings )( void )
{
	return &jointSettings;
}

enum
{
	jointRevolute,
	jointDistance,
	jointPrismatic,
	jointWeld,
	jointWheel,
	jointMouse,
};

static b2BodyId getGround( World* world )
{
	if ( B2_IS_NULL( world->ground ) )
	{
		b2BodyDef def = b2DefaultBodyDef();
		def.userData = (void*)(intptr_t)-1;
		world->ground = b2CreateBody( world->id, &def );
	}
	return world->ground;
}

static void setUpJoint( World* world, b2JointDef* base, int joint, int slotA, int slotB )
{
	const JointSettings* s = &jointSettings;
	base->userData = (void*)(intptr_t)joint;
	base->bodyIdA = slotA < 0 ? getGround( world ) : world->bodies[slotA];
	base->bodyIdB = slotB < 0 ? getGround( world ) : world->bodies[slotB];
	base->localFrameA = (b2Transform){ { s->anchorAX, s->anchorAY }, makeRotation( s->angleA ) };
	base->localFrameB = (b2Transform){ { s->anchorBX, s->anchorBY }, makeRotation( s->angleB ) };
	base->collideConnected = s->collide != 0;
	if ( s->breakForce > 0.0f )
	{
		base->forceThreshold = s->breakForce;
	}
}

// A negative slot is the world. `joint` is a free joint slot.
void EXPORT( createJoint )( World* world, int joint, int kind, int slotA, int slotB )
{
	const JointSettings* s = &jointSettings;
	bool hasSpring = s->hertz > 0.0f;
	b2JointId id = b2_nullJointId;

	switch ( kind )
	{
		case jointRevolute:
		{
			b2RevoluteJointDef def = b2DefaultRevoluteJointDef();
			setUpJoint( world, &def.base, joint, slotA, slotB );
			def.enableSpring = hasSpring;
			def.hertz = s->hertz;
			def.dampingRatio = s->damping;
			def.enableLimit = s->hasLimits != 0;
			def.lowerAngle = s->lower;
			def.upperAngle = s->upper;
			def.enableMotor = s->hasMotor != 0;
			def.motorSpeed = s->motorSpeed;
			def.maxMotorTorque = s->maxMotor;
			id = b2CreateRevoluteJoint( world->id, &def );
			break;
		}

		case jointDistance:
		{
			b2DistanceJointDef def = b2DefaultDistanceJointDef();
			setUpJoint( world, &def.base, joint, slotA, slotB );
			def.length = b2MaxFloat( s->length, 0.005f );
			// Limits only count when the joint isn't stiff. A spring of 0 hertz makes it a rope.
			def.enableSpring = hasSpring || s->hasLimits != 0;
			def.hertz = s->hertz;
			def.dampingRatio = s->damping;
			def.enableLimit = s->hasLimits != 0;
			def.minLength = s->lower;
			def.maxLength = s->upper;
			id = b2CreateDistanceJoint( world->id, &def );
			break;
		}

		case jointPrismatic:
		{
			b2PrismaticJointDef def = b2DefaultPrismaticJointDef();
			setUpJoint( world, &def.base, joint, slotA, slotB );
			def.enableSpring = hasSpring;
			def.hertz = s->hertz;
			def.dampingRatio = s->damping;
			def.enableLimit = s->hasLimits != 0;
			def.lowerTranslation = s->lower;
			def.upperTranslation = s->upper;
			def.enableMotor = s->hasMotor != 0;
			def.motorSpeed = s->motorSpeed;
			def.maxMotorForce = s->maxMotor;
			id = b2CreatePrismaticJoint( world->id, &def );
			break;
		}

		case jointWeld:
		{
			b2WeldJointDef def = b2DefaultWeldJointDef();
			setUpJoint( world, &def.base, joint, slotA, slotB );
			def.linearHertz = s->hertz;
			def.linearDampingRatio = s->damping;
			def.angularHertz = s->hertz;
			def.angularDampingRatio = s->damping;
			id = b2CreateWeldJoint( world->id, &def );
			break;
		}

		case jointWheel:
		{
			b2WheelJointDef def = b2DefaultWheelJointDef();
			setUpJoint( world, &def.base, joint, slotA, slotB );
			def.enableSpring = hasSpring;
			def.hertz = s->hertz;
			def.dampingRatio = s->damping;
			def.enableLimit = s->hasLimits != 0;
			def.lowerTranslation = s->lower;
			def.upperTranslation = s->upper;
			def.enableMotor = s->hasMotor != 0;
			def.motorSpeed = s->motorSpeed;
			def.maxMotorTorque = s->maxMotor;
			id = b2CreateWheelJoint( world->id, &def );
			break;
		}

		case jointMouse:
		{
			// Frame A is the target, in the world.
			b2MotorJointDef def = b2DefaultMotorJointDef();
			setUpJoint( world, &def.base, joint, slotA, slotB );
			def.linearHertz = s->hertz;
			def.linearDampingRatio = s->damping;
			def.maxSpringForce = s->maxMotor;
			// Keeps what hangs on the target from spinning.
			b2MassData mass = b2Body_GetMassData( def.base.bodyIdB );
			if ( mass.mass > 0.0f )
			{
				float weight = mass.mass * b2Length( b2World_GetGravity( world->id ) );
				def.maxVelocityTorque = 0.25f * sqrtf( mass.rotationalInertia / mass.mass ) * weight;
			}
			id = b2CreateMotorJoint( world->id, &def );
			break;
		}

		default:
			break;
	}

	world->joints = reserve( world->joints, &world->jointCapacity, joint + 1, sizeof( b2JointId ) );
	world->joints[joint] = id;
	b2Joint_WakeBodies( id );
}

// Not needed when one of its bodies was destroyed, which takes the joint with it.
void EXPORT( destroyJoint )( World* world, int joint )
{
	b2Joint_WakeBodies( world->joints[joint] );
	b2DestroyJoint( world->joints[joint] );
	world->joints[joint] = b2_nullJointId;
}

// Where the joint is: an angle, a length or a way along a line.
float EXPORT( getJointValue )( World* world, int joint )
{
	b2JointId id = world->joints[joint];
	switch ( b2Joint_GetType( id ) )
	{
		case b2_revoluteJoint:
			return b2RevoluteJoint_GetCurrentAngle( id );
		case b2_distanceJoint:
			return b2DistanceJoint_GetCurrentLength( id );
		case b2_prismaticJoint:
			return b2PrismaticJoint_GetCurrentTranslation( id );
		case b2_wheelJoint:
		{
			b2BodyId bodyA = b2Joint_GetBodyA( id );
			b2BodyId bodyB = b2Joint_GetBodyB( id );
			b2Transform frameA = b2Joint_GetLocalFrameA( id );
			b2Pos pointA = b2Body_GetWorldPoint( bodyA, frameA.p );
			b2Pos pointB = b2Body_GetWorldPoint( bodyB, b2Joint_GetLocalFrameB( id ).p );
			b2Vec2 axis = b2Body_GetWorldVector( bodyA, b2Rot_GetXAxis( frameA.q ) );
			return b2Dot( b2SubPos( pointB, pointA ), axis );
		}
		default:
			return b2Joint_GetLinearSeparation( id );
	}
}

// Newtons that the joint had to hold in the last step.
float EXPORT( getJointForce )( World* world, int joint )
{
	return b2Length( b2Joint_GetConstraintForce( world->joints[joint] ) );
}

void EXPORT( setMotorSpeed )( World* world, int joint, float speed )
{
	b2JointId id = world->joints[joint];
	b2Joint_WakeBodies( id );
	switch ( b2Joint_GetType( id ) )
	{
		case b2_revoluteJoint:
			b2RevoluteJoint_SetTargetMotorSpeed( id, speed );
			break;
		case b2_prismaticJoint:
			b2PrismaticJoint_SetTargetMotorSpeed( id, speed );
			break;
		case b2_wheelJoint:
			b2WheelJoint_SetTargetMotorSpeed( id, speed );
			break;
		default:
			break;
	}
}

void EXPORT( setLimits )( World* world, int joint, int hasLimits, float lower, float upper )
{
	b2JointId id = world->joints[joint];
	b2Joint_WakeBodies( id );
	switch ( b2Joint_GetType( id ) )
	{
		case b2_revoluteJoint:
			b2RevoluteJoint_EnableLimit( id, hasLimits != 0 );
			b2RevoluteJoint_SetLimits( id, lower, upper );
			break;
		case b2_distanceJoint:
			b2DistanceJoint_EnableLimit( id, hasLimits != 0 );
			b2DistanceJoint_EnableSpring( id, hasLimits != 0 || b2DistanceJoint_GetSpringHertz( id ) > 0.0f );
			if ( hasLimits != 0 )
			{
				b2DistanceJoint_SetLimits( id, lower, upper );
			}
			break;
		case b2_prismaticJoint:
			b2PrismaticJoint_EnableLimit( id, hasLimits != 0 );
			b2PrismaticJoint_SetLimits( id, lower, upper );
			break;
		case b2_wheelJoint:
			b2WheelJoint_EnableLimit( id, hasLimits != 0 );
			b2WheelJoint_SetLimits( id, lower, upper );
			break;
		default:
			break;
	}
}

void EXPORT( setRestLength )( World* world, int joint, float length )
{
	b2Joint_WakeBodies( world->joints[joint] );
	b2DistanceJoint_SetRestLength( world->joints[joint], b2MaxFloat( length, 0.005f ) );
}

void EXPORT( setTarget )( World* world, int joint, float x, float y )
{
	b2Joint_SetLocalFrameA( world->joints[joint], (b2Transform){ { x, y }, b2Rot_identity } );
	b2Joint_WakeBodies( world->joints[joint] );
}

// ---------------------------------------------------------------------------------------------
// Steps

static int findPair( World* world, b2ShapeId shapeA, b2ShapeId shapeB, bool isSensor, b2Vec2 normal )
{
	Key key = {
		getSlot( b2Shape_GetBody( shapeA ) ),
		getShapeIndex( shapeA ),
		getSlot( b2Shape_GetBody( shapeB ) ),
		getShapeIndex( shapeB ),
	};
	if ( key.a > key.c )
	{
		key = (Key){ key.c, key.d, key.a, key.b };
		normal = b2Neg( normal );
	}

	int index = lookUp( &world->pairTable, key );
	if ( index < 0 )
	{
		if ( world->freePairCount > 0 )
		{
			index = world->freePairs[--world->freePairCount];
		}
		else
		{
			index = world->pairCount++;
			world->pairs = reserve( world->pairs, &world->pairCapacity, world->pairCount, sizeof( Pair ) );
		}
		world->pairs[index] = (Pair){ .key = key, .normal = normal, .isSensor = isSensor };
		insert( &world->pairTable, key, index );
	}
	return index;
}

static void changePair( World* world, int index, int delta )
{
	Pair* pair = world->pairs + index;
	pair->count += delta;
	if ( pair->changed == false )
	{
		pair->changed = true;
		world->changedPairs = reserve( world->changedPairs, &world->changedPairCapacity,
									   world->changedPairCount + 1, sizeof( int ) );
		world->changedPairs[world->changedPairCount++] = index;
	}
}

static Key makeOverlapKey( b2ShapeId sensor, b2ShapeId visitor )
{
	return (Key){ sensor.index1, visitor.index1, sensor.generation, visitor.generation };
}

// The shapes in an end event may be gone by now, so ends are looked up by the ids from the begin.
// All ends of a step come before all begins, because an index can be used again within a step.
static void readContacts( World* world )
{
	b2ContactEvents contacts = b2World_GetContactEvents( world->id );
	b2SensorEvents overlaps = b2World_GetSensorEvents( world->id );

	for ( int i = 0; i < contacts.endCount; ++i )
	{
		changePair( world, world->contactPairs[contacts.endEvents[i].contactId.index1], -1 );
	}

	for ( int i = 0; i < overlaps.endCount; ++i )
	{
		Key key = makeOverlapKey( overlaps.endEvents[i].sensorShapeId, overlaps.endEvents[i].visitorShapeId );
		changePair( world, lookUp( &world->overlapTable, key ), -1 );
		erase( &world->overlapTable, key );
	}

	for ( int i = 0; i < contacts.beginCount; ++i )
	{
		b2ContactBeginTouchEvent event = contacts.beginEvents[i];
		b2Vec2 normal = b2Contact_GetData( event.contactId ).manifold.normal;
		int pair = findPair( world, event.shapeIdA, event.shapeIdB, false, normal );
		world->contactPairs = reserve( world->contactPairs, &world->contactPairCapacity,
									   event.contactId.index1 + 1, sizeof( int ) );
		world->contactPairs[event.contactId.index1] = pair;
		changePair( world, pair, 1 );
	}

	for ( int i = 0; i < overlaps.beginCount; ++i )
	{
		b2SensorBeginTouchEvent event = overlaps.beginEvents[i];
		int pair = findPair( world, event.sensorShapeId, event.visitorShapeId, true, b2Vec2_zero );
		insert( &world->overlapTable, makeOverlapKey( event.sensorShapeId, event.visitorShapeId ), pair );
		changePair( world, pair, 1 );
	}
}

static void addEvent( World* world, const Pair* pair, bool began )
{
	world->events = reserve( world->events, &world->eventCapacity, world->eventCount + 1, sizeof( ContactEvent ) );
	b2Vec2 normal = began ? pair->normal : b2Vec2_zero;
	world->events[world->eventCount++] = (ContactEvent){
		.slotA = pair->key.a,
		.shapeA = pair->key.b,
		.slotB = pair->key.c,
		.shapeB = pair->key.d,
		.flags = ( began ? contactBegan : 0 ) | ( pair->isSensor ? contactIsSensor : 0 ),
		.normalX = normal.x,
		.normalY = normal.y,
	};
	if ( pair->isSensor == false )
	{
		world->touchingCount += began ? 1 : -1;
	}
}

// Ends go first: a body that slides from one shape to the next is told of the new one last.
static void writeEvents( World* world )
{
	world->eventCount = 0;

	for ( int i = 0; i < world->changedPairCount; ++i )
	{
		Pair* pair = world->pairs + world->changedPairs[i];
		if ( pair->count == 0 && pair->reported )
		{
			addEvent( world, pair, false );
		}
	}

	for ( int i = 0; i < world->changedPairCount; ++i )
	{
		int index = world->changedPairs[i];
		Pair* pair = world->pairs + index;
		pair->changed = false;
		if ( pair->count == 0 )
		{
			erase( &world->pairTable, pair->key );
			world->freePairs = reserve( world->freePairs, &world->freePairCapacity, world->freePairCount + 1,
										sizeof( int ) );
			world->freePairs[world->freePairCount++] = index;
		}
		else if ( pair->reported == false )
		{
			pair->reported = true;
			addEvent( world, pair, true );
		}
	}

	world->changedPairCount = 0;
}

static void readMovedBodies( World* world )
{
	b2BodyEvents events = b2World_GetBodyEvents( world->id );
	world->moved = reserve( world->moved, &world->movedCapacity, events.moveCount, sizeof( int ) );
	world->movedCount = events.moveCount;

	for ( int i = 0; i < events.moveCount; ++i )
	{
		const b2BodyMoveEvent* event = events.moveEvents + i;
		int slot = (int)(intptr_t)event->userData;
		BodyState* state = world->states + slot;
		state->x = event->transform.p.x;
		state->y = event->transform.p.y;
		state->rotation = getAngle( event->transform.q );
		readVelocity( world, slot );
		world->moved[i] = slot;
	}
}

// One hit for each two shapes that hit each other: the hardest, if there are several.
static void readHits( World* world )
{
	b2ContactEvents contacts = b2World_GetContactEvents( world->id );
	world->hitCount = 0;
	world->hits = reserve( world->hits, &world->hitCapacity, contacts.hitCount, sizeof( HitEvent ) );

	for ( int i = 0; i < contacts.hitCount; ++i )
	{
		const b2ContactHitEvent* event = contacts.hitEvents + i;
		if ( b2Shape_IsValid( event->shapeIdA ) == false || b2Shape_IsValid( event->shapeIdB ) == false )
		{
			continue;
		}

		Pair* pair = world->pairs + findPair( world, event->shapeIdA, event->shapeIdB, false, event->normal );
		if ( pair->hit == 0 )
		{
			pair->hit = ++world->hitCount;
		}
		else if ( world->hits[pair->hit - 1].speed >= event->approachSpeed )
		{
			continue;
		}

		bool isSwapped = pair->key.a != getSlot( b2Shape_GetBody( event->shapeIdA ) );
		b2Vec2 normal = isSwapped ? b2Neg( event->normal ) : event->normal;
		world->hits[pair->hit - 1] = (HitEvent){
			.slotA = pair->key.a,
			.shapeA = pair->key.b,
			.slotB = pair->key.c,
			.shapeB = pair->key.d,
			.normalX = normal.x,
			.normalY = normal.y,
			.x = event->point.x,
			.y = event->point.y,
			.speed = event->approachSpeed,
		};
	}

	for ( int i = 0; i < world->hitCount; ++i )
	{
		const HitEvent* hit = world->hits + i;
		int pair = lookUp( &world->pairTable, (Key){ hit->slotA, hit->shapeA, hit->slotB, hit->shapeB } );
		world->pairs[pair].hit = 0;
		// A pair that no contact holds would never be freed.
		changePair( world, pair, 0 );
	}
}

static void readJoints( World* world )
{
	b2JointEvents events = b2World_GetJointEvents( world->id );
	world->strained = reserve( world->strained, &world->strainedCapacity, events.count, sizeof( int ) );
	world->strainedCount = events.count;
	for ( int i = 0; i < events.count; ++i )
	{
		world->strained[i] = (int)(intptr_t)events.jointEvents[i].userData;
	}
}

// Returns the number of contact events.
int EXPORT( step )( World* world, float seconds, int subSteps )
{
	// A body that does not move in this step stands still, so this also settles those that stopped.
	for ( int i = 0; i < world->movedCount; ++i )
	{
		BodyState* state = world->states + world->moved[i];
		state->previousX = state->x;
		state->previousY = state->y;
		state->previousRotation = state->rotation;
	}

	stepTime = seconds;
	stepNumber += 1;
	b2World_Step( world->id, seconds, subSteps );

	readMovedBodies( world );
	readContacts( world );
	readHits( world );
	writeEvents( world );
	readJoints( world );
	return world->eventCount;
}

// ---------------------------------------------------------------------------------------------
// Queries. `defineFilter` says which shapes the next ones are about.

static b2QueryFilter queryFilter;
static int ignoredSlot;
static bool findsSensors;

// `ignored` is the slot of a body that is left out, or a negative number.
void EXPORT( defineFilter )( uint32_t maskLow, uint32_t maskHigh, int ignored, int withSensors )
{
	queryFilter = (b2QueryFilter){ .categoryBits = UINT64_MAX, .maskBits = (uint64_t)maskHigh << 32 | maskLow };
	ignoredSlot = ignored;
	findsSensors = withSensors != 0;
}

static bool isWanted( b2ShapeId shape )
{
	return ( findsSensors || b2Shape_IsSensor( shape ) == false ) && getSlot( b2Shape_GetBody( shape ) ) != ignoredSlot;
}

typedef struct RayHit
{
	int32_t slot, shape;
	float x, y, normalX, normalY;
	// Part of the way to the end of the ray, from 0 to 1.
	float fraction;
} RayHit;

static RayHit* rayHits;
static int rayHitCount;
static int rayHitCapacity;
static bool findsAll;
static bool isRay;

static float onCastHit( b2ShapeId shape, b2Pos point, b2Vec2 normal, float fraction, void* context )
{
	(void)context;
	// A negative number goes on as if this shape were not there. The fraction is 0 for a shape that
	// the cast starts in, which rays don't see.
	if ( ( isRay && fraction == 0.0f ) || isWanted( shape ) == false )
	{
		return -1.0f;
	}

	if ( findsAll == false )
	{
		rayHitCount = 0;
	}
	rayHits = reserve( rayHits, &rayHitCapacity, rayHitCount + 1, sizeof( RayHit ) );
	rayHits[rayHitCount++] = (RayHit){
		.slot = getSlot( b2Shape_GetBody( shape ) ),
		.shape = getShapeIndex( shape ),
		.x = point.x,
		.y = point.y,
		.normalX = normal.x,
		.normalY = normal.y,
		.fraction = fraction,
	};
	return findsAll ? 1.0f : fraction;
}

RayHit* EXPORT( getRayHits )( void )
{
	return rayHits;
}

// Returns the number of hits: at most the nearest one, or with `all` every one, in any order.
int EXPORT( castRay )( World* world, float fromX, float fromY, float deltaX, float deltaY, int all )
{
	rayHitCount = 0;
	findsAll = all != 0;
	isRay = true;
	b2World_CastRay( world->id, (b2Pos){ fromX, fromY }, (b2Vec2){ deltaX, deltaY }, queryFilter, onCastHit, NULL );
	return rayHitCount;
}

// A convex shape from the first points of `reservePoints`, with a rounding around it.
static b2ShapeProxy makeProxy( int pointCount, float radius )
{
	return b2MakeProxy( points, pointCount, radius );
}

// Moves a shape along a line. Returns 1 and writes a hit if something is in the way.
int EXPORT( castShape )( World* world, float fromX, float fromY, float deltaX, float deltaY, int pointCount, float radius )
{
	rayHitCount = 0;
	findsAll = false;
	isRay = false;
	b2ShapeProxy proxy = makeProxy( pointCount, radius );
	b2World_CastShape( world->id, (b2Pos){ fromX, fromY }, &proxy, (b2Vec2){ deltaX, deltaY }, queryFilter, onCastHit, NULL );
	return rayHitCount;
}

static int* found;
static int foundCount;
static int foundCapacity;

static bool onOverlap( b2ShapeId shape, void* context )
{
	(void)context;
	if ( isWanted( shape ) == false )
	{
		return true;
	}

	int slot = getSlot( b2Shape_GetBody( shape ) );
	for ( int i = 0; i < foundCount; ++i )
	{
		if ( found[i] == slot )
		{
			return true;
		}
	}
	found = reserve( found, &foundCapacity, foundCount + 1, sizeof( int ) );
	found[foundCount++] = slot;
	return true;
}

int* EXPORT( getFound )( void )
{
	return found;
}

// Returns the number of bodies that touch the shape, each once.
int EXPORT( overlapShape )( World* world, float x, float y, int pointCount, float radius )
{
	foundCount = 0;
	b2ShapeProxy proxy = makeProxy( pointCount, radius );
	b2World_OverlapShape( world->id, (b2Pos){ x, y }, &proxy, queryFilter, onOverlap, NULL );
	return foundCount;
}

void EXPORT( explode )( World* world, float x, float y, float radius, float falloff, float impulse, uint32_t maskLow,
						uint32_t maskHigh )
{
	b2ExplosionDef def = b2DefaultExplosionDef();
	def.maskBits = (uint64_t)maskHigh << 32 | maskLow;
	def.position = (b2Pos){ x, y };
	def.radius = radius;
	def.falloff = falloff;
	def.impulsePerLength = impulse;
	b2World_Explode( world->id, &def );

	for ( int slot = 0; slot < world->bodyCapacity; ++slot )
	{
		if ( B2_IS_NON_NULL( world->bodies[slot] ) )
		{
			readVelocity( world, slot );
		}
	}
}

// ---------------------------------------------------------------------------------------------
// Movers: characters that go where they are told and slide along what is in the way. They are no
// bodies. A mover is an upright capsule.

enum
{
	maxMoverPlanes = 32,

	moverGrounded = 1,
	moverOnWall = 2,
	moverOnCeiling = 4,
};

// Filled in before `moveMover`, and read after it. All are 4 bytes.
typedef struct Mover
{
	// Set by the caller.
	float radius, halfLength;
	// The least that the normal of ground points up, 0 to 1.
	float minGroundNormal;
	// How far it is pulled down to stay on the ground.
	float snap;
	// One-way platforms of this body don't hold it. Negative is none.
	int32_t droppedSlot;

	// Set by the caller, and changed.
	float x, y;
	float velocityX, velocityY;
	int32_t flags;
	// What it stands on, or -1.
	int32_t groundSlot;
	float groundNormalX, groundNormalY;
} Mover;

static Mover mover;

Mover* EXPORT( getMover )( void )
{
	return &mover;
}

typedef struct MoverPlane
{
	b2ShapeId shape;
	b2Pos point;
} MoverPlane;

typedef struct MoverQuery
{
	b2Capsule capsule;
	// Where it was before it moved, which decides on what it can land.
	b2Pos start;
	b2Pos position;
	b2CollisionPlane planes[maxMoverPlanes];
	MoverPlane extras[maxMoverPlanes];
	int planeCount;
	// Where it wants to go: below 0 to the left, above 0 to the right.
	float directionX;
	// For casts.
	b2ShapeCastInput input;
	b2Vec2 castNormal;
	b2ShapeId castShape;
	float fraction;
} MoverQuery;

static b2CastOutput castAtShape( const b2ShapeCastInput* input, b2ShapeId shape, b2Pos origin )
{
	b2WorldTransform world = b2Body_GetTransform( b2Shape_GetBody( shape ) );
	b2Transform transform = b2ToRelativeTransform( world, origin );
	b2ShapeCastInput local = *input;
	b2Vec2 middle = b2Vec2_zero;
	for ( int i = 0; i < local.proxy.count; ++i )
	{
		local.proxy.points[i] = b2InvTransformPoint( transform, input->proxy.points[i] );
		middle = b2MulAdd( middle, 1.0f / local.proxy.count, local.proxy.points[i] );
	}
	local.translation = b2InvRotateVector( transform.q, input->translation );

	b2CastOutput result = { 0 };
	switch ( b2Shape_GetType( shape ) )
	{
		case b2_circleShape:
		{
			b2Circle circle = b2Shape_GetCircle( shape );
			result = b2CastShapeCircle( &circle, &local );
			break;
		}
		case b2_capsuleShape:
		{
			b2Capsule capsule = b2Shape_GetCapsule( shape );
			result = b2CastShapeCapsule( &capsule, &local );
			break;
		}
		case b2_polygonShape:
		{
			b2Polygon polygon = b2Shape_GetPolygon( shape );
			result = b2CastShapePolygon( &polygon, &local );
			break;
		}
		case b2_segmentShape:
		{
			b2Segment segment = b2Shape_GetSegment( shape );
			result = b2CastShapeSegment( &segment, &local );
			break;
		}
		case b2_chainSegmentShape:
		{
			b2Segment segment = b2Shape_GetChainSegment( shape ).segment;
			// Nothing touches the back of a chain.
			if ( b2Cross( b2Sub( middle, segment.point1 ), b2Sub( segment.point2, segment.point1 ) ) >= 0.0f )
			{
				result = b2CastShapeSegment( &segment, &local );
			}
			break;
		}
		default:
			break;
	}
	result.normal = b2RotateVector( transform.q, result.normal );
	return result;
}

// Whether a one-way platform is in the way: only when the mover came from above it.
static bool holdsMover( const MoverQuery* query, b2ShapeId shape )
{
	if ( getSlot( b2Shape_GetBody( shape ) ) == mover.droppedSlot )
	{
		return false;
	}

	// The lowest point of the mover at the start has to be above the highest of the platform there.
	b2Vec2 up = getUp( shape );
	float reach = query->capsule.radius + mover.halfLength * b2AbsFloat( up.y );
	b2Pos lowest = b2OffsetPos( query->start, b2MulSV( -reach, up ) );
	b2Pos nearest = b2Shape_GetClosestPoint( shape, b2OffsetPos( lowest, up ) );
	return b2Dot( b2SubPos( lowest, nearest ), up ) > -0.03f;
}

static bool stopsMover( const MoverQuery* query, b2ShapeId shape )
{
	return isWanted( shape ) && ( isOneWay( shape ) == false || holdsMover( query, shape ) );
}

static bool onMoverPlane( b2ShapeId shape, const b2PlaneResult* plane, void* context )
{
	MoverQuery* query = context;
	if ( stopsMover( query, shape ) && query->planeCount < maxMoverPlanes )
	{
		b2Plane side = plane->plane;
		// It would climb a slope that is too steep to stand on by walking against it. So the slope
		// is an upright wall for a mover that goes towards it, and only others slide down along it.
		if ( side.normal.y < 0.0f && -side.normal.y < mover.minGroundNormal && side.normal.x * query->directionX < 0.0f )
		{
			float width = b2AbsFloat( side.normal.x );
			side = (b2Plane){ { side.normal.x / width, 0.0f }, side.offset / width };
		}
		query->planes[query->planeCount] = (b2CollisionPlane){ side, FLT_MAX, 0.0f, true };
		query->extras[query->planeCount] = (MoverPlane){ shape, b2OffsetPos( query->position, plane->point ) };
		query->planeCount += 1;
	}
	return query->planeCount < maxMoverPlanes;
}

// Finds what the mover touches. A margin also finds what is that near.
static void findPlanes( World* world, MoverQuery* query, float margin )
{
	b2Capsule capsule = query->capsule;
	capsule.radius += margin;
	query->planeCount = 0;
	b2World_CollideMover( world->id, query->position, &capsule, queryFilter, onMoverPlane, query );
}

static bool onMoverCast( b2ShapeId shape, void* context )
{
	MoverQuery* query = context;
	if ( stopsMover( query, shape ) )
	{
		query->input.maxFraction = query->fraction;
		b2CastOutput result = castAtShape( &query->input, shape, query->position );
		// It slides along what it touches already.
		if ( result.hit && result.fraction > 0.0f && result.fraction < query->fraction )
		{
			query->fraction = result.fraction;
			query->castNormal = result.normal;
			query->castShape = shape;
		}
	}
	return true;
}

// Returns the part of the way that is free, from 0 to 1.
static float castMover( World* world, MoverQuery* query, b2Vec2 delta )
{
	b2Vec2 centers[2] = { query->capsule.center1, query->capsule.center2 };
	query->input = (b2ShapeCastInput){
		.proxy = b2MakeProxy( centers, 2, query->capsule.radius ),
		.translation = delta,
		.maxFraction = 1.0f,
		.canEncroach = true,
	};
	query->fraction = 1.0f;

	float halfWidth = query->capsule.radius;
	float halfHeight = query->capsule.radius + mover.halfLength;
	b2AABB box = {
		{ b2MinFloat( delta.x, 0.0f ) - halfWidth, b2MinFloat( delta.y, 0.0f ) - halfHeight },
		{ b2MaxFloat( delta.x, 0.0f ) + halfWidth, b2MaxFloat( delta.y, 0.0f ) + halfHeight },
	};
	b2World_OverlapAABB( world->id, query->position, box, queryFilter, onMoverCast, query );
	return query->fraction;
}

// Gives bodies the speed with which the mover runs into them, as if it had no end of mass.
static void pushBodies( MoverQuery* query, b2Vec2 velocity )
{
	for ( int i = 0; i < query->planeCount; ++i )
	{
		b2BodyId body = b2Shape_GetBody( query->extras[i].shape );
		b2Vec2 normal = b2Neg( query->planes[i].plane.normal );
		// What it stands on isn't pushed.
		if ( b2Body_GetType( body ) != b2_dynamicBody || normal.y >= mover.minGroundNormal )
		{
			continue;
		}

		b2Pos point = query->extras[i].point;
		b2MassData mass = b2Body_GetMassData( body );
		float arm = b2Cross( b2SubPos( point, b2Body_GetWorldCenter( body ) ), normal );
		bool turns = mass.rotationalInertia > 0.0f && b2Body_IsFixedRotation( body ) == false;
		float inverseMass = 1.0f / mass.mass + ( turns ? arm * arm / mass.rotationalInertia : 0.0f );
		float approach = b2Dot( b2Sub( velocity, b2Body_GetWorldPointVelocity( body, point ) ), normal );
		if ( approach > 0.0f )
		{
			b2Body_ApplyLinearImpulse( body, b2MulSV( approach / inverseMass, normal ), point, true );
		}
	}
}

void EXPORT( moveMover )( World* world, float seconds )
{
	MoverQuery query = {
		.capsule = { { 0.0f, -mover.halfLength }, { 0.0f, mover.halfLength }, mover.radius },
		.start = { mover.x, mover.y },
		.position = { mover.x, mover.y },
	};
	b2Vec2 velocity = { mover.velocityX, mover.velocityY };
	bool walks = ( mover.flags & moverGrounded ) != 0 && velocity.y >= 0.0f;

	// On the ground it goes along the slope at its own speed, and gravity doesn't pull it down there.
	b2Vec2 delta = b2MulSV( seconds, velocity );
	if ( walks )
	{
		delta = b2MulSV( seconds * velocity.x, (b2Vec2){ -mover.groundNormalY, mover.groundNormalX } );
		if ( mover.groundSlot >= 0 && B2_IS_NON_NULL( world->bodies[mover.groundSlot] ) )
		{
			b2Pos feet = { mover.x, mover.y + mover.halfLength + mover.radius };
			b2Vec2 carried = b2Body_GetWorldPointVelocity( world->bodies[mover.groundSlot], feet );
			delta = b2MulAdd( delta, seconds, carried );
		}
	}

	query.directionX = delta.x;
	b2Pos target = b2OffsetPos( query.position, delta );
	for ( int i = 0; i < 5; ++i )
	{
		findPlanes( world, &query, 0.0f );
		b2Vec2 way = b2SolvePlanes( b2SubPos( target, query.position ), query.planes, query.planeCount ).delta;
		way = b2MulSV( castMover( world, &query, way ), way );
		query.position = b2OffsetPos( query.position, way );
		if ( b2LengthSquared( way ) < 0.001f * 0.001f )
		{
			break;
		}
	}

	mover.flags = 0;
	mover.groundSlot = -1;
	mover.groundNormalX = 0.0f;
	mover.groundNormalY = 0.0f;

	findPlanes( world, &query, 0.01f );
	pushBodies( &query, velocity );

	float best = mover.minGroundNormal;
	int planeCount = 0;
	for ( int i = 0; i < query.planeCount; ++i )
	{
		b2Vec2 normal = query.planes[i].plane.normal;
		if ( -normal.y >= mover.minGroundNormal )
		{
			if ( velocity.y >= 0.0f && -normal.y >= best )
			{
				best = -normal.y;
				mover.flags |= moverGrounded;
				mover.groundSlot = getSlot( b2Shape_GetBody( query.extras[i].shape ) );
				mover.groundNormalX = normal.x;
				mover.groundNormalY = normal.y;
			}
			continue;
		}
		if ( normal.y > 0.7f )
		{
			mover.flags |= moverOnCeiling;
		}
		else if ( normal.y > -0.3f )
		{
			mover.flags |= moverOnWall;
		}
		// Only these take speed away. The slope of the ground doesn't.
		query.planes[planeCount] = query.planes[i];
		query.planes[planeCount].push = 1.0f;
		planeCount += 1;
	}

	if ( walks && ( mover.flags & moverGrounded ) == 0 && mover.snap > 0.0f )
	{
		b2Vec2 down = { 0.0f, mover.snap };
		float fraction = castMover( world, &query, down );
		if ( fraction < 1.0f && -query.castNormal.y >= mover.minGroundNormal )
		{
			query.position = b2OffsetPos( query.position, b2MulSV( fraction, down ) );
			mover.flags |= moverGrounded;
			mover.groundSlot = getSlot( b2Shape_GetBody( query.castShape ) );
			mover.groundNormalX = query.castNormal.x;
			mover.groundNormalY = query.castNormal.y;
		}
	}

	velocity = b2ClipVector( velocity, query.planes, planeCount );
	if ( ( mover.flags & moverGrounded ) != 0 )
	{
		velocity.y = 0.0f;
	}
	mover.velocityX = velocity.x;
	mover.velocityY = velocity.y;
	mover.x = query.position.x;
	mover.y = query.position.y;
}

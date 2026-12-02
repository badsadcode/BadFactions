#define ICALL_TABLE_corlib 1

static int corlib_icall_indexes [] = {
137,
147,
148,
149,
150,
151,
152,
153,
154,
155,
158,
159,
224,
225,
226,
244,
245,
249,
250,
251,
315,
316,
319,
348,
349,
351,
353,
355,
357,
362,
370,
371,
372,
373,
423,
424,
425,
426,
427,
428,
429,
430,
464,
471,
472,
540,
546,
549,
551,
556,
557,
559,
560,
564,
565,
567,
568,
571,
572,
573,
576,
578,
580,
582,
584,
593,
649,
651,
653,
663,
664,
665,
667,
672,
673,
674,
675,
676,
684,
685,
686,
690,
691,
693,
695,
830,
981,
982,
4954,
4955,
4957,
4958,
4959,
4960,
4962,
4963,
4964,
4975,
4977,
4981,
4983,
4985,
5035,
5036,
5038,
5039,
5040,
5041,
5042,
5044,
5046,
5554,
5557,
5559,
5560,
5561,
5996,
5997,
5998,
5999,
6015,
6016,
6017,
6112,
6122,
6123,
6124,
6125,
6126,
6269,
6271,
6272,
6294,
6308,
6315,
6322,
6333,
6336,
6357,
6435,
6437,
6443,
6458,
6478,
6479,
6487,
6489,
6496,
6497,
6500,
6505,
6511,
6512,
6519,
6521,
6533,
6536,
6537,
6538,
6548,
6558,
6564,
6565,
6566,
6568,
6569,
6586,
6588,
6603,
6621,
6647,
6671,
6672,
7118,
7192,
7193,
7341,
7342,
7346,
7349,
7393,
7891,
7895,
7905,
8462,
8483,
8485,
8487,
};
void ves_icall_System_Array_InternalCreate (int,int,int,int,int);
int ves_icall_System_Array_GetCorElementTypeOfElementTypeInternal (int);
int ves_icall_System_Array_IsValueOfElementTypeInternal (int,int);
int ves_icall_System_Array_CanChangePrimitive (int,int,int);
int ves_icall_System_Array_FastCopy (int,int,int,int,int);
int ves_icall_System_Array_GetLengthInternal_raw (int,int,int);
int ves_icall_System_Array_GetLowerBoundInternal_raw (int,int,int);
void ves_icall_System_Array_GetGenericValue_icall (int,int,int);
void ves_icall_System_Array_GetValueImpl_raw (int,int,int,int);
void ves_icall_System_Array_SetGenericValue_icall (int,int,int);
void ves_icall_System_Array_SetValueImpl_raw (int,int,int,int);
void ves_icall_System_Array_SetValueRelaxedImpl_raw (int,int,int,int);
void ves_icall_System_Runtime_RuntimeImports_ZeroMemory (int,int);
void ves_icall_System_Runtime_RuntimeImports_Memmove (int,int,int);
void ves_icall_System_Buffer_BulkMoveWithWriteBarrier (int,int,int,int);
int ves_icall_System_Delegate_CreateDelegate_internal_raw (int,int,int,int,int);
int ves_icall_System_Delegate_GetVirtualMethod_internal_raw (int,int);
void ves_icall_System_Enum_GetEnumValuesAndNames_raw (int,int,int,int);
int ves_icall_System_Enum_InternalGetCorElementType (int);
void ves_icall_System_Enum_InternalGetUnderlyingType_raw (int,int,int);
int ves_icall_System_Environment_get_ProcessorCount ();
int ves_icall_System_Environment_get_TickCount ();
void ves_icall_System_Environment_FailFast_raw (int,int,int,int);
void ves_icall_System_GC_register_ephemeron_array_raw (int,int);
int ves_icall_System_GC_get_ephemeron_tombstone_raw (int);
void ves_icall_System_GC_SuppressFinalize_raw (int,int);
void ves_icall_System_GC_ReRegisterForFinalize_raw (int,int);
void ves_icall_System_GC_GetGCMemoryInfo (int,int,int,int,int,int);
int ves_icall_System_GC_AllocPinnedArray_raw (int,int,int);
int ves_icall_System_Object_MemberwiseClone_raw (int,int);
double ves_icall_System_Math_Ceiling (double);
double ves_icall_System_Math_Floor (double);
double ves_icall_System_Math_Sqrt (double);
double ves_icall_System_Math_ModF (double,int);
float ves_icall_System_MathF_Ceiling (float);
float ves_icall_System_MathF_Cos (float);
float ves_icall_System_MathF_Floor (float);
float ves_icall_System_MathF_Pow (float,float);
float ves_icall_System_MathF_Sin (float);
float ves_icall_System_MathF_Sqrt (float);
float ves_icall_System_MathF_Tan (float);
float ves_icall_System_MathF_ModF (float,int);
int ves_icall_RuntimeMethodHandle_GetFunctionPointer_raw (int,int);
void ves_icall_RuntimeMethodHandle_ReboxFromNullable_raw (int,int,int);
void ves_icall_RuntimeMethodHandle_ReboxToNullable_raw (int,int,int,int);
int ves_icall_RuntimeType_GetCorrespondingInflatedMethod_raw (int,int,int);
void ves_icall_RuntimeType_make_array_type_raw (int,int,int,int);
void ves_icall_RuntimeType_make_byref_type_raw (int,int,int);
void ves_icall_RuntimeType_make_pointer_type_raw (int,int,int);
void ves_icall_RuntimeType_MakeGenericType_raw (int,int,int,int);
int ves_icall_RuntimeType_GetMethodsByName_native_raw (int,int,int,int,int);
int ves_icall_RuntimeType_GetPropertiesByName_native_raw (int,int,int,int,int);
int ves_icall_RuntimeType_GetConstructors_native_raw (int,int,int);
int ves_icall_System_RuntimeType_CreateInstanceInternal_raw (int,int);
void ves_icall_RuntimeType_GetDeclaringMethod_raw (int,int,int);
void ves_icall_System_RuntimeType_getFullName_raw (int,int,int,int,int);
void ves_icall_RuntimeType_GetGenericArgumentsInternal_raw (int,int,int,int);
int ves_icall_RuntimeType_GetGenericParameterPosition (int);
int ves_icall_RuntimeType_GetEvents_native_raw (int,int,int,int);
int ves_icall_RuntimeType_GetFields_native_raw (int,int,int,int,int);
void ves_icall_RuntimeType_GetInterfaces_raw (int,int,int);
int ves_icall_RuntimeType_GetNestedTypes_native_raw (int,int,int,int,int);
void ves_icall_RuntimeType_GetDeclaringType_raw (int,int,int);
void ves_icall_RuntimeType_GetName_raw (int,int,int);
void ves_icall_RuntimeType_GetNamespace_raw (int,int,int);
int ves_icall_RuntimeType_FunctionPointerReturnAndParameterTypes_raw (int,int);
int ves_icall_RuntimeTypeHandle_GetAttributes (int);
int ves_icall_RuntimeTypeHandle_GetMetadataToken_raw (int,int);
void ves_icall_RuntimeTypeHandle_GetGenericTypeDefinition_impl_raw (int,int,int);
int ves_icall_RuntimeTypeHandle_GetCorElementType (int);
int ves_icall_RuntimeTypeHandle_HasInstantiation (int);
int ves_icall_RuntimeTypeHandle_IsInstanceOfType_raw (int,int,int);
int ves_icall_RuntimeTypeHandle_HasReferences_raw (int,int);
int ves_icall_RuntimeTypeHandle_GetArrayRank_raw (int,int);
void ves_icall_RuntimeTypeHandle_GetAssembly_raw (int,int,int);
void ves_icall_RuntimeTypeHandle_GetElementType_raw (int,int,int);
void ves_icall_RuntimeTypeHandle_GetModule_raw (int,int,int);
void ves_icall_RuntimeTypeHandle_GetBaseType_raw (int,int,int);
int ves_icall_RuntimeTypeHandle_type_is_assignable_from_raw (int,int,int);
int ves_icall_RuntimeTypeHandle_IsGenericTypeDefinition (int);
int ves_icall_RuntimeTypeHandle_GetGenericParameterInfo_raw (int,int);
int ves_icall_RuntimeTypeHandle_is_subclass_of_raw (int,int,int);
int ves_icall_RuntimeTypeHandle_IsByRefLike_raw (int,int);
void ves_icall_System_RuntimeTypeHandle_internal_from_name_raw (int,int,int,int,int,int);
int ves_icall_System_String_FastAllocateString_raw (int,int);
int ves_icall_System_Type_internal_from_handle_raw (int,int);
int ves_icall_System_ValueType_InternalGetHashCode_raw (int,int,int);
int ves_icall_System_ValueType_Equals_raw (int,int,int,int);
int ves_icall_System_Threading_Interlocked_CompareExchange_Int (int,int,int);
void ves_icall_System_Threading_Interlocked_CompareExchange_Object (int,int,int,int);
int ves_icall_System_Threading_Interlocked_Decrement_Int (int);
int ves_icall_System_Threading_Interlocked_Increment_Int (int);
int ves_icall_System_Threading_Interlocked_Exchange_Int (int,int);
void ves_icall_System_Threading_Interlocked_Exchange_Object (int,int,int);
int64_t ves_icall_System_Threading_Interlocked_CompareExchange_Long (int,int64_t,int64_t);
int64_t ves_icall_System_Threading_Interlocked_Exchange_Long (int,int64_t);
int ves_icall_System_Threading_Interlocked_Add_Int (int,int);
void ves_icall_System_Threading_Monitor_Monitor_Enter_raw (int,int);
void mono_monitor_exit_icall_raw (int,int);
void ves_icall_System_Threading_Monitor_Monitor_pulse_all_raw (int,int);
int ves_icall_System_Threading_Monitor_Monitor_wait_raw (int,int,int,int);
void ves_icall_System_Threading_Monitor_Monitor_try_enter_with_atomic_var_raw (int,int,int,int,int);
void ves_icall_System_Threading_Thread_InitInternal_raw (int,int);
int ves_icall_System_Threading_Thread_GetCurrentThread ();
void ves_icall_System_Threading_InternalThread_Thread_free_internal_raw (int,int);
int ves_icall_System_Threading_Thread_GetState_raw (int,int);
void ves_icall_System_Threading_Thread_SetState_raw (int,int,int);
void ves_icall_System_Threading_Thread_ClrState_raw (int,int,int);
void ves_icall_System_Threading_Thread_SetName_icall_raw (int,int,int,int);
int ves_icall_System_Threading_Thread_YieldInternal ();
void ves_icall_System_Threading_Thread_SetPriority_raw (int,int,int);
void ves_icall_System_Runtime_Loader_AssemblyLoadContext_PrepareForAssemblyLoadContextRelease_raw (int,int,int);
int ves_icall_System_Runtime_Loader_AssemblyLoadContext_GetLoadContextForAssembly_raw (int,int);
int ves_icall_System_Runtime_Loader_AssemblyLoadContext_InternalLoadFile_raw (int,int,int,int);
int ves_icall_System_Runtime_Loader_AssemblyLoadContext_InternalInitializeNativeALC_raw (int,int,int,int,int);
int ves_icall_System_Runtime_Loader_AssemblyLoadContext_InternalLoadFromStream_raw (int,int,int,int,int,int);
int ves_icall_System_GCHandle_InternalAlloc_raw (int,int,int);
void ves_icall_System_GCHandle_InternalFree_raw (int,int);
int ves_icall_System_GCHandle_InternalGet_raw (int,int);
void ves_icall_System_GCHandle_InternalSet_raw (int,int,int);
int ves_icall_System_Runtime_InteropServices_Marshal_GetLastPInvokeError ();
void ves_icall_System_Runtime_InteropServices_Marshal_SetLastPInvokeError (int);
void ves_icall_System_Runtime_InteropServices_Marshal_StructureToPtr_raw (int,int,int,int);
int ves_icall_System_Runtime_CompilerServices_RuntimeHelpers_InternalGetHashCode_raw (int,int);
int ves_icall_System_Runtime_CompilerServices_RuntimeHelpers_GetUninitializedObjectInternal_raw (int,int);
void ves_icall_System_Runtime_CompilerServices_RuntimeHelpers_InitializeArray_raw (int,int,int);
int ves_icall_System_Runtime_CompilerServices_RuntimeHelpers_GetSpanDataFrom_raw (int,int,int,int);
int ves_icall_System_Runtime_CompilerServices_RuntimeHelpers_SufficientExecutionStack ();
int ves_icall_System_Runtime_CompilerServices_RuntimeHelpers_InternalBox_raw (int,int,int);
int ves_icall_System_Reflection_Assembly_GetEntryAssembly_raw (int);
int ves_icall_System_Reflection_Assembly_InternalLoad_raw (int,int,int,int);
int ves_icall_System_Reflection_Assembly_InternalGetType_raw (int,int,int,int,int,int);
int ves_icall_System_Reflection_AssemblyName_GetNativeName (int);
int ves_icall_MonoCustomAttrs_GetCustomAttributesInternal_raw (int,int,int,int);
int ves_icall_MonoCustomAttrs_GetCustomAttributesDataInternal_raw (int,int);
int ves_icall_MonoCustomAttrs_IsDefinedInternal_raw (int,int,int);
int ves_icall_System_Reflection_FieldInfo_internal_from_handle_type_raw (int,int,int);
int ves_icall_System_Reflection_FieldInfo_get_marshal_info_raw (int,int);
int ves_icall_System_Reflection_LoaderAllocatorScout_Destroy (int);
void ves_icall_System_Reflection_RuntimeAssembly_GetInfo_raw (int,int,int,int);
void ves_icall_System_Reflection_Assembly_GetManifestModuleInternal_raw (int,int,int);
void ves_icall_System_Reflection_RuntimeCustomAttributeData_ResolveArgumentsInternal_raw (int,int,int,int,int,int,int);
void ves_icall_RuntimeEventInfo_get_event_info_raw (int,int,int);
int ves_icall_reflection_get_token_raw (int,int);
int ves_icall_System_Reflection_EventInfo_internal_from_handle_type_raw (int,int,int);
int ves_icall_RuntimeFieldInfo_ResolveType_raw (int,int);
int ves_icall_RuntimeFieldInfo_GetParentType_raw (int,int,int);
int ves_icall_RuntimeFieldInfo_GetFieldOffset_raw (int,int);
int ves_icall_RuntimeFieldInfo_GetValueInternal_raw (int,int,int);
int ves_icall_RuntimeFieldInfo_GetRawConstantValue_raw (int,int);
int ves_icall_reflection_get_token_raw (int,int);
void ves_icall_get_method_info_raw (int,int,int);
int ves_icall_get_method_attributes (int);
int ves_icall_System_Reflection_MonoMethodInfo_get_parameter_info_raw (int,int,int);
int ves_icall_System_MonoMethodInfo_get_retval_marshal_raw (int,int);
int ves_icall_System_Reflection_RuntimeMethodInfo_GetMethodFromHandleInternalType_native_raw (int,int,int,int);
int ves_icall_RuntimeMethodInfo_get_name_raw (int,int);
int ves_icall_RuntimeMethodInfo_get_base_method_raw (int,int,int);
int ves_icall_reflection_get_token_raw (int,int);
int ves_icall_InternalInvoke_raw (int,int,int,int,int);
void ves_icall_RuntimeMethodInfo_GetPInvoke_raw (int,int,int,int,int);
int ves_icall_RuntimeMethodInfo_MakeGenericMethod_impl_raw (int,int,int);
int ves_icall_RuntimeMethodInfo_GetGenericArguments_raw (int,int);
int ves_icall_RuntimeMethodInfo_GetGenericMethodDefinition_raw (int,int);
int ves_icall_RuntimeMethodInfo_get_IsGenericMethodDefinition_raw (int,int);
int ves_icall_RuntimeMethodInfo_get_IsGenericMethod_raw (int,int);
void ves_icall_InvokeClassConstructor_raw (int,int);
int ves_icall_InternalInvoke_raw (int,int,int,int,int);
int ves_icall_reflection_get_token_raw (int,int);
int ves_icall_System_Reflection_RuntimeModule_ResolveMethodToken_raw (int,int,int,int,int,int);
void ves_icall_RuntimePropertyInfo_get_property_info_raw (int,int,int,int);
int ves_icall_reflection_get_token_raw (int,int);
int ves_icall_System_Reflection_RuntimePropertyInfo_internal_from_handle_type_raw (int,int,int);
void ves_icall_DynamicMethod_create_dynamic_method_raw (int,int,int,int,int);
void ves_icall_AssemblyBuilder_basic_init_raw (int,int);
void ves_icall_AssemblyBuilder_UpdateNativeCustomAttributes_raw (int,int);
void ves_icall_ModuleBuilder_basic_init_raw (int,int);
void ves_icall_ModuleBuilder_set_wrappers_type_raw (int,int,int);
int ves_icall_ModuleBuilder_getToken_raw (int,int,int,int);
void ves_icall_ModuleBuilder_RegisterToken_raw (int,int,int,int);
int ves_icall_TypeBuilder_create_runtime_class_raw (int,int);
int ves_icall_System_Diagnostics_Debugger_IsAttached_internal ();
int ves_icall_System_Diagnostics_StackFrame_GetFrameInfo (int,int,int,int,int,int,int,int);
void ves_icall_System_Diagnostics_StackTrace_GetTrace (int,int,int,int);
int ves_icall_Mono_RuntimeClassHandle_GetTypeFromClass (int);
void ves_icall_Mono_RuntimeGPtrArrayHandle_GPtrArrayFree (int);
int ves_icall_Mono_SafeStringMarshal_StringToUtf8 (int);
void ves_icall_Mono_SafeStringMarshal_GFree (int);
static void *corlib_icall_funcs [] = {
// token 137,
ves_icall_System_Array_InternalCreate,
// token 147,
ves_icall_System_Array_GetCorElementTypeOfElementTypeInternal,
// token 148,
ves_icall_System_Array_IsValueOfElementTypeInternal,
// token 149,
ves_icall_System_Array_CanChangePrimitive,
// token 150,
ves_icall_System_Array_FastCopy,
// token 151,
ves_icall_System_Array_GetLengthInternal_raw,
// token 152,
ves_icall_System_Array_GetLowerBoundInternal_raw,
// token 153,
ves_icall_System_Array_GetGenericValue_icall,
// token 154,
ves_icall_System_Array_GetValueImpl_raw,
// token 155,
ves_icall_System_Array_SetGenericValue_icall,
// token 158,
ves_icall_System_Array_SetValueImpl_raw,
// token 159,
ves_icall_System_Array_SetValueRelaxedImpl_raw,
// token 224,
ves_icall_System_Runtime_RuntimeImports_ZeroMemory,
// token 225,
ves_icall_System_Runtime_RuntimeImports_Memmove,
// token 226,
ves_icall_System_Buffer_BulkMoveWithWriteBarrier,
// token 244,
ves_icall_System_Delegate_CreateDelegate_internal_raw,
// token 245,
ves_icall_System_Delegate_GetVirtualMethod_internal_raw,
// token 249,
ves_icall_System_Enum_GetEnumValuesAndNames_raw,
// token 250,
ves_icall_System_Enum_InternalGetCorElementType,
// token 251,
ves_icall_System_Enum_InternalGetUnderlyingType_raw,
// token 315,
ves_icall_System_Environment_get_ProcessorCount,
// token 316,
ves_icall_System_Environment_get_TickCount,
// token 319,
ves_icall_System_Environment_FailFast_raw,
// token 348,
ves_icall_System_GC_register_ephemeron_array_raw,
// token 349,
ves_icall_System_GC_get_ephemeron_tombstone_raw,
// token 351,
ves_icall_System_GC_SuppressFinalize_raw,
// token 353,
ves_icall_System_GC_ReRegisterForFinalize_raw,
// token 355,
ves_icall_System_GC_GetGCMemoryInfo,
// token 357,
ves_icall_System_GC_AllocPinnedArray_raw,
// token 362,
ves_icall_System_Object_MemberwiseClone_raw,
// token 370,
ves_icall_System_Math_Ceiling,
// token 371,
ves_icall_System_Math_Floor,
// token 372,
ves_icall_System_Math_Sqrt,
// token 373,
ves_icall_System_Math_ModF,
// token 423,
ves_icall_System_MathF_Ceiling,
// token 424,
ves_icall_System_MathF_Cos,
// token 425,
ves_icall_System_MathF_Floor,
// token 426,
ves_icall_System_MathF_Pow,
// token 427,
ves_icall_System_MathF_Sin,
// token 428,
ves_icall_System_MathF_Sqrt,
// token 429,
ves_icall_System_MathF_Tan,
// token 430,
ves_icall_System_MathF_ModF,
// token 464,
ves_icall_RuntimeMethodHandle_GetFunctionPointer_raw,
// token 471,
ves_icall_RuntimeMethodHandle_ReboxFromNullable_raw,
// token 472,
ves_icall_RuntimeMethodHandle_ReboxToNullable_raw,
// token 540,
ves_icall_RuntimeType_GetCorrespondingInflatedMethod_raw,
// token 546,
ves_icall_RuntimeType_make_array_type_raw,
// token 549,
ves_icall_RuntimeType_make_byref_type_raw,
// token 551,
ves_icall_RuntimeType_make_pointer_type_raw,
// token 556,
ves_icall_RuntimeType_MakeGenericType_raw,
// token 557,
ves_icall_RuntimeType_GetMethodsByName_native_raw,
// token 559,
ves_icall_RuntimeType_GetPropertiesByName_native_raw,
// token 560,
ves_icall_RuntimeType_GetConstructors_native_raw,
// token 564,
ves_icall_System_RuntimeType_CreateInstanceInternal_raw,
// token 565,
ves_icall_RuntimeType_GetDeclaringMethod_raw,
// token 567,
ves_icall_System_RuntimeType_getFullName_raw,
// token 568,
ves_icall_RuntimeType_GetGenericArgumentsInternal_raw,
// token 571,
ves_icall_RuntimeType_GetGenericParameterPosition,
// token 572,
ves_icall_RuntimeType_GetEvents_native_raw,
// token 573,
ves_icall_RuntimeType_GetFields_native_raw,
// token 576,
ves_icall_RuntimeType_GetInterfaces_raw,
// token 578,
ves_icall_RuntimeType_GetNestedTypes_native_raw,
// token 580,
ves_icall_RuntimeType_GetDeclaringType_raw,
// token 582,
ves_icall_RuntimeType_GetName_raw,
// token 584,
ves_icall_RuntimeType_GetNamespace_raw,
// token 593,
ves_icall_RuntimeType_FunctionPointerReturnAndParameterTypes_raw,
// token 649,
ves_icall_RuntimeTypeHandle_GetAttributes,
// token 651,
ves_icall_RuntimeTypeHandle_GetMetadataToken_raw,
// token 653,
ves_icall_RuntimeTypeHandle_GetGenericTypeDefinition_impl_raw,
// token 663,
ves_icall_RuntimeTypeHandle_GetCorElementType,
// token 664,
ves_icall_RuntimeTypeHandle_HasInstantiation,
// token 665,
ves_icall_RuntimeTypeHandle_IsInstanceOfType_raw,
// token 667,
ves_icall_RuntimeTypeHandle_HasReferences_raw,
// token 672,
ves_icall_RuntimeTypeHandle_GetArrayRank_raw,
// token 673,
ves_icall_RuntimeTypeHandle_GetAssembly_raw,
// token 674,
ves_icall_RuntimeTypeHandle_GetElementType_raw,
// token 675,
ves_icall_RuntimeTypeHandle_GetModule_raw,
// token 676,
ves_icall_RuntimeTypeHandle_GetBaseType_raw,
// token 684,
ves_icall_RuntimeTypeHandle_type_is_assignable_from_raw,
// token 685,
ves_icall_RuntimeTypeHandle_IsGenericTypeDefinition,
// token 686,
ves_icall_RuntimeTypeHandle_GetGenericParameterInfo_raw,
// token 690,
ves_icall_RuntimeTypeHandle_is_subclass_of_raw,
// token 691,
ves_icall_RuntimeTypeHandle_IsByRefLike_raw,
// token 693,
ves_icall_System_RuntimeTypeHandle_internal_from_name_raw,
// token 695,
ves_icall_System_String_FastAllocateString_raw,
// token 830,
ves_icall_System_Type_internal_from_handle_raw,
// token 981,
ves_icall_System_ValueType_InternalGetHashCode_raw,
// token 982,
ves_icall_System_ValueType_Equals_raw,
// token 4954,
ves_icall_System_Threading_Interlocked_CompareExchange_Int,
// token 4955,
ves_icall_System_Threading_Interlocked_CompareExchange_Object,
// token 4957,
ves_icall_System_Threading_Interlocked_Decrement_Int,
// token 4958,
ves_icall_System_Threading_Interlocked_Increment_Int,
// token 4959,
ves_icall_System_Threading_Interlocked_Exchange_Int,
// token 4960,
ves_icall_System_Threading_Interlocked_Exchange_Object,
// token 4962,
ves_icall_System_Threading_Interlocked_CompareExchange_Long,
// token 4963,
ves_icall_System_Threading_Interlocked_Exchange_Long,
// token 4964,
ves_icall_System_Threading_Interlocked_Add_Int,
// token 4975,
ves_icall_System_Threading_Monitor_Monitor_Enter_raw,
// token 4977,
mono_monitor_exit_icall_raw,
// token 4981,
ves_icall_System_Threading_Monitor_Monitor_pulse_all_raw,
// token 4983,
ves_icall_System_Threading_Monitor_Monitor_wait_raw,
// token 4985,
ves_icall_System_Threading_Monitor_Monitor_try_enter_with_atomic_var_raw,
// token 5035,
ves_icall_System_Threading_Thread_InitInternal_raw,
// token 5036,
ves_icall_System_Threading_Thread_GetCurrentThread,
// token 5038,
ves_icall_System_Threading_InternalThread_Thread_free_internal_raw,
// token 5039,
ves_icall_System_Threading_Thread_GetState_raw,
// token 5040,
ves_icall_System_Threading_Thread_SetState_raw,
// token 5041,
ves_icall_System_Threading_Thread_ClrState_raw,
// token 5042,
ves_icall_System_Threading_Thread_SetName_icall_raw,
// token 5044,
ves_icall_System_Threading_Thread_YieldInternal,
// token 5046,
ves_icall_System_Threading_Thread_SetPriority_raw,
// token 5554,
ves_icall_System_Runtime_Loader_AssemblyLoadContext_PrepareForAssemblyLoadContextRelease_raw,
// token 5557,
ves_icall_System_Runtime_Loader_AssemblyLoadContext_GetLoadContextForAssembly_raw,
// token 5559,
ves_icall_System_Runtime_Loader_AssemblyLoadContext_InternalLoadFile_raw,
// token 5560,
ves_icall_System_Runtime_Loader_AssemblyLoadContext_InternalInitializeNativeALC_raw,
// token 5561,
ves_icall_System_Runtime_Loader_AssemblyLoadContext_InternalLoadFromStream_raw,
// token 5996,
ves_icall_System_GCHandle_InternalAlloc_raw,
// token 5997,
ves_icall_System_GCHandle_InternalFree_raw,
// token 5998,
ves_icall_System_GCHandle_InternalGet_raw,
// token 5999,
ves_icall_System_GCHandle_InternalSet_raw,
// token 6015,
ves_icall_System_Runtime_InteropServices_Marshal_GetLastPInvokeError,
// token 6016,
ves_icall_System_Runtime_InteropServices_Marshal_SetLastPInvokeError,
// token 6017,
ves_icall_System_Runtime_InteropServices_Marshal_StructureToPtr_raw,
// token 6112,
ves_icall_System_Runtime_CompilerServices_RuntimeHelpers_InternalGetHashCode_raw,
// token 6122,
ves_icall_System_Runtime_CompilerServices_RuntimeHelpers_GetUninitializedObjectInternal_raw,
// token 6123,
ves_icall_System_Runtime_CompilerServices_RuntimeHelpers_InitializeArray_raw,
// token 6124,
ves_icall_System_Runtime_CompilerServices_RuntimeHelpers_GetSpanDataFrom_raw,
// token 6125,
ves_icall_System_Runtime_CompilerServices_RuntimeHelpers_SufficientExecutionStack,
// token 6126,
ves_icall_System_Runtime_CompilerServices_RuntimeHelpers_InternalBox_raw,
// token 6269,
ves_icall_System_Reflection_Assembly_GetEntryAssembly_raw,
// token 6271,
ves_icall_System_Reflection_Assembly_InternalLoad_raw,
// token 6272,
ves_icall_System_Reflection_Assembly_InternalGetType_raw,
// token 6294,
ves_icall_System_Reflection_AssemblyName_GetNativeName,
// token 6308,
ves_icall_MonoCustomAttrs_GetCustomAttributesInternal_raw,
// token 6315,
ves_icall_MonoCustomAttrs_GetCustomAttributesDataInternal_raw,
// token 6322,
ves_icall_MonoCustomAttrs_IsDefinedInternal_raw,
// token 6333,
ves_icall_System_Reflection_FieldInfo_internal_from_handle_type_raw,
// token 6336,
ves_icall_System_Reflection_FieldInfo_get_marshal_info_raw,
// token 6357,
ves_icall_System_Reflection_LoaderAllocatorScout_Destroy,
// token 6435,
ves_icall_System_Reflection_RuntimeAssembly_GetInfo_raw,
// token 6437,
ves_icall_System_Reflection_Assembly_GetManifestModuleInternal_raw,
// token 6443,
ves_icall_System_Reflection_RuntimeCustomAttributeData_ResolveArgumentsInternal_raw,
// token 6458,
ves_icall_RuntimeEventInfo_get_event_info_raw,
// token 6478,
ves_icall_reflection_get_token_raw,
// token 6479,
ves_icall_System_Reflection_EventInfo_internal_from_handle_type_raw,
// token 6487,
ves_icall_RuntimeFieldInfo_ResolveType_raw,
// token 6489,
ves_icall_RuntimeFieldInfo_GetParentType_raw,
// token 6496,
ves_icall_RuntimeFieldInfo_GetFieldOffset_raw,
// token 6497,
ves_icall_RuntimeFieldInfo_GetValueInternal_raw,
// token 6500,
ves_icall_RuntimeFieldInfo_GetRawConstantValue_raw,
// token 6505,
ves_icall_reflection_get_token_raw,
// token 6511,
ves_icall_get_method_info_raw,
// token 6512,
ves_icall_get_method_attributes,
// token 6519,
ves_icall_System_Reflection_MonoMethodInfo_get_parameter_info_raw,
// token 6521,
ves_icall_System_MonoMethodInfo_get_retval_marshal_raw,
// token 6533,
ves_icall_System_Reflection_RuntimeMethodInfo_GetMethodFromHandleInternalType_native_raw,
// token 6536,
ves_icall_RuntimeMethodInfo_get_name_raw,
// token 6537,
ves_icall_RuntimeMethodInfo_get_base_method_raw,
// token 6538,
ves_icall_reflection_get_token_raw,
// token 6548,
ves_icall_InternalInvoke_raw,
// token 6558,
ves_icall_RuntimeMethodInfo_GetPInvoke_raw,
// token 6564,
ves_icall_RuntimeMethodInfo_MakeGenericMethod_impl_raw,
// token 6565,
ves_icall_RuntimeMethodInfo_GetGenericArguments_raw,
// token 6566,
ves_icall_RuntimeMethodInfo_GetGenericMethodDefinition_raw,
// token 6568,
ves_icall_RuntimeMethodInfo_get_IsGenericMethodDefinition_raw,
// token 6569,
ves_icall_RuntimeMethodInfo_get_IsGenericMethod_raw,
// token 6586,
ves_icall_InvokeClassConstructor_raw,
// token 6588,
ves_icall_InternalInvoke_raw,
// token 6603,
ves_icall_reflection_get_token_raw,
// token 6621,
ves_icall_System_Reflection_RuntimeModule_ResolveMethodToken_raw,
// token 6647,
ves_icall_RuntimePropertyInfo_get_property_info_raw,
// token 6671,
ves_icall_reflection_get_token_raw,
// token 6672,
ves_icall_System_Reflection_RuntimePropertyInfo_internal_from_handle_type_raw,
// token 7118,
ves_icall_DynamicMethod_create_dynamic_method_raw,
// token 7192,
ves_icall_AssemblyBuilder_basic_init_raw,
// token 7193,
ves_icall_AssemblyBuilder_UpdateNativeCustomAttributes_raw,
// token 7341,
ves_icall_ModuleBuilder_basic_init_raw,
// token 7342,
ves_icall_ModuleBuilder_set_wrappers_type_raw,
// token 7346,
ves_icall_ModuleBuilder_getToken_raw,
// token 7349,
ves_icall_ModuleBuilder_RegisterToken_raw,
// token 7393,
ves_icall_TypeBuilder_create_runtime_class_raw,
// token 7891,
ves_icall_System_Diagnostics_Debugger_IsAttached_internal,
// token 7895,
ves_icall_System_Diagnostics_StackFrame_GetFrameInfo,
// token 7905,
ves_icall_System_Diagnostics_StackTrace_GetTrace,
// token 8462,
ves_icall_Mono_RuntimeClassHandle_GetTypeFromClass,
// token 8483,
ves_icall_Mono_RuntimeGPtrArrayHandle_GPtrArrayFree,
// token 8485,
ves_icall_Mono_SafeStringMarshal_StringToUtf8,
// token 8487,
ves_icall_Mono_SafeStringMarshal_GFree,
};
static uint8_t corlib_icall_flags [] = {
0,
0,
0,
0,
0,
4,
4,
0,
4,
0,
4,
4,
0,
0,
0,
4,
4,
4,
0,
4,
0,
0,
4,
4,
4,
4,
4,
0,
4,
4,
0,
0,
0,
0,
0,
0,
0,
0,
0,
0,
0,
0,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
0,
4,
4,
4,
4,
4,
4,
4,
4,
0,
4,
4,
0,
0,
4,
4,
4,
4,
4,
4,
4,
4,
0,
4,
4,
4,
4,
4,
4,
4,
4,
0,
0,
0,
0,
0,
0,
0,
0,
0,
4,
4,
4,
4,
4,
4,
0,
4,
4,
4,
4,
4,
0,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
0,
0,
4,
4,
4,
4,
4,
0,
4,
4,
4,
4,
0,
4,
4,
4,
4,
4,
0,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
0,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
4,
0,
0,
0,
0,
0,
0,
0,
};
